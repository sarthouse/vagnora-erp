import net from 'node:net';
import { execFile } from 'node:child_process';
import { DRIVERS_IMPRESORA } from '../../../../public/lib/ssotConstants.js';

const CP850_ESPECIALES = { 'á': 0xA0, 'Á': 0xB5, 'é': 0x82, 'É': 0x90, 'í': 0xA1, 'Í': 0xD6, 'ó': 0xA2, 'Ó': 0xE0, 'ú': 0xA3, 'Ú': 0xE9, 'ñ': 0xA4, 'Ñ': 0xA5, 'ü': 0x81, 'Ü': 0x9A, '°': 0xF8, '¿': 0xA8, '¡': 0xAD, 'ä': 0x84, 'ë': 0x89, 'ï': 0x8B, 'ö': 0x94, 'Ä': 0x8E, 'Ë': 0xD4, 'Ï': 0xD7, 'Ö': 0xE3, 'à': 0x85, 'è': 0x8A, 'ì': 0x8C, 'ò': 0x95, 'ù': 0x97, 'À': 0xC0, 'È': 0xD4, 'Ì': 0xD8, 'Ò': 0xE2, 'Ù': 0xE3 };

export function encodeCp850(texto) {
  const bytes = [];
  for (const ch of String(texto ?? '')) {
    const especial = CP850_ESPECIALES[ch];
    if (especial !== undefined) { bytes.push(especial); continue; }
    const code = ch.codePointAt(0);
    bytes.push(code !== undefined && code < 128 ? code : 0x3F);
  }
  return Buffer.from(bytes);
}

/** Buffer crudo para enviar: ESC_POS viaja en CP850 (latin1); el resto en UTF-8. */
export function bufferParaImpresora(data, impresora = {}) {
  if (Buffer.isBuffer(data)) return data;
  const texto = String(data ?? '');
  if (String(impresora.lenguaje || '').toUpperCase() === 'ESC_POS') {
    return Buffer.from(texto.split('').map((c) => c.charCodeAt(0) & 0xFF));
  }
  return Buffer.from(texto, 'utf8');
}

export function parseHostPort(destino, puertoDefault = 9100) {
  const raw = String(destino || '').trim();
  if (!raw) return { host: '', port: Number(puertoDefault) || 9100 };
  if (raw.startsWith('[')) {
    const cierre = raw.indexOf(']');
    const host = raw.slice(1, cierre === -1 ? raw.length : cierre);
    const resto = cierre === -1 ? '' : raw.slice(cierre + 1);
    const port = resto.startsWith(':') ? Number(resto.slice(1)) : Number(puertoDefault) || 9100;
    return { host, port: Number.isFinite(port) && port > 0 ? port : 9100 };
  }
  const partes = raw.split(':');
  if (partes.length === 2) {
    const port = Number(partes[1]);
    return { host: partes[0], port: Number.isFinite(port) && port > 0 ? port : 9100 };
  }
  // IPv6 sin corchetes o host sin puerto: puerto por defecto.
  return { host: raw, port: Number(puertoDefault) || 9100 };
}

export class TcpRawAdapter {
  constructor({ connectFn = net.createConnection, timeoutMs = 5000 } = {}) {
    this.connectFn = connectFn;
    this.timeoutMs = timeoutMs;
  }

  enviar(data, impresora = {}) {
    const rawDest = String(impresora.destino || '').trim();
    if (!rawDest) return Promise.reject(new Error('La impresora TCP/IP no tiene IP o host configurado.'));
    const { host, port } = parseHostPort(rawDest, impresora.puerto || 9100);
    const buf = bufferParaImpresora(data, impresora);

    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve({ sent: true, bytes: buf.length, host, port });
      };

      const socket = this.connectFn({ host, port }, () => {
        socket.write(buf, (writeErr) => {
          if (writeErr) {
            socket.destroy();
            done(writeErr);
          } else {
            socket.end();
          }
        });
      });

      if (typeof socket.setTimeout === 'function') {
        socket.setTimeout(this.timeoutMs, () => {
          socket.destroy();
          done(new Error(`Timeout conectando a impresora ${host}:${port}`));
        });
      }
      socket.on('close', () => done());
      socket.on('error', (err) => done(err));
    });
  }
}

export class WindowsRawAdapter {
  constructor({ execFileFn = execFile, platform = process.platform } = {}) {
    this.execFileFn = execFileFn;
    this.platform = platform;
  }

  listar() {
    if (this.platform !== 'win32') return Promise.resolve([]);
    return new Promise((resolve) => {
      this.execFileFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name'],
        { timeout: 5000 },
        (err, stdout) => {
          if (err || !stdout) return resolve([]);
          const list = String(stdout)
            .split(/\r?\n/)
            .map(s => s.trim())
            .filter(Boolean);
          resolve(list);
        },
      );
    });
  }

  enviar(data, impresora = {}) {
    if (this.platform !== 'win32') {
      return Promise.reject(new Error('El driver windows_raw solo está disponible en Windows.'));
    }
    const printerName = String(impresora.destino || '').trim();
    if (!printerName) {
      return Promise.reject(new Error('Debe indicar el nombre de la impresora en Windows.'));
    }
    const buf = bufferParaImpresora(data, impresora);
    const b64 = buf.toString('base64');
    const safePrinter = printerName.replace(/'/g, "''");

    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class VngRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOA di);
  [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
  public static void Send(string printerName, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(printerName, out h, IntPtr.Zero)) throw new Exception("No se pudo abrir impresora: " + Marshal.GetLastWin32Error());
    try {
      var di = new DOCINFOA { pDocName = "VG-ERP", pDataType = "RAW" };
      if (!StartDocPrinter(h, 1, di)) throw new Exception("StartDocPrinter error: " + Marshal.GetLastWin32Error());
      try {
        StartPagePrinter(h);
        IntPtr p = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, p, bytes.Length);
          int written = 0;
          if (!WritePrinter(h, p, bytes.Length, out written)) throw new Exception("WritePrinter error: " + Marshal.GetLastWin32Error());
        } finally { Marshal.FreeCoTaskMem(p); }
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
"@
[VngRawPrinter]::Send('${safePrinter}', [Convert]::FromBase64String('${b64}'))
`;

    return new Promise((resolve, reject) => {
      this.execFileFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 10000 },
        (err, _stdout, stderr) => {
          if (err) return reject(new Error(stderr?.trim() || err.message));
          resolve({ sent: true, bytes: buf.length, printer: printerName });
        },
      );
    });
  }
}

export class BrowserPdfAdapter {
  enviar(data) {
    const bytes = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data || ''), 'utf8');
    // Honesto: nada salió a hardware; el payload queda listo para descarga/vista en el navegador.
    return Promise.resolve({ sent: false, mode: 'browser', listo_para_descarga: true, bytes });
  }
}

export function createPrinterAdapter(driver = DRIVERS_IMPRESORA.WINDOWS_RAW, deps = {}) {
  if (driver === DRIVERS_IMPRESORA.TCP_IP) return new TcpRawAdapter(deps);
  if (driver === DRIVERS_IMPRESORA.BROWSER) return new BrowserPdfAdapter();
  return new WindowsRawAdapter(deps);
}
