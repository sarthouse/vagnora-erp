import net from 'node:net';
import { execFile } from 'node:child_process';
import { DRIVERS_IMPRESORA } from '../../../../public/lib/ssotConstants.js';

export class TcpRawAdapter {
  constructor({ connectFn = net.createConnection, timeoutMs = 5000 } = {}) {
    this.connectFn = connectFn;
    this.timeoutMs = timeoutMs;
  }

  enviar(data, impresora = {}) {
    const rawDest = String(impresora.destino || '').trim();
    if (!rawDest) return Promise.reject(new Error('La impresora TCP/IP no tiene IP o host configurado.'));
    const [host, portStr] = rawDest.split(':');
    const port = Number(portStr || impresora.puerto || 9100);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data || ''), 'utf8');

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
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data || ''), 'utf8');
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
    return Promise.resolve({ sent: true, mode: 'browser', bytes });
  }
}

export function createPrinterAdapter(driver = DRIVERS_IMPRESORA.WINDOWS_RAW, deps = {}) {
  if (driver === DRIVERS_IMPRESORA.TCP_IP) return new TcpRawAdapter(deps);
  if (driver === DRIVERS_IMPRESORA.BROWSER) return new BrowserPdfAdapter();
  return new WindowsRawAdapter(deps);
}
