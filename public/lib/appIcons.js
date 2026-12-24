/**
 * Íconos SVG de identidad por aplicación (mosaicos geométricos con siluetas
 * con siluetas limpias y paleta diferenciada por módulo).
 * Todos llevan aria-hidden="true" y escalan de 14px (menú) a 56px (launcher).
 */

const tile = (bg1, bg2, body, id) => `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="vg-ai-${id}" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect width="48" height="48" rx="12" fill="url(#vg-ai-${id})"/>
  ${body}
</svg>`;

export const APP_ICONS = Object.freeze({
  canales: tile('#4F46E5', '#06B6D4', `
    <circle cx="24" cy="24" r="11" stroke="#fff" stroke-width="2.4" fill="#fff" fill-opacity="0.14"/>
    <ellipse cx="24" cy="24" rx="5.5" ry="11" stroke="#fff" stroke-width="2"/>
    <path d="M13.5 21h21M13.5 27h21" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>
    <circle cx="33" cy="14" r="4.5" fill="#FDE047"/>
  `, 'canales'),

  compras: tile('#EA580C', '#F59E0B', `
    <path d="M14 19h20l-1.8 15a2.5 2.5 0 0 1-2.5 2.2H18.3a2.5 2.5 0 0 1-2.5-2.2L14 19Z" fill="#fff" fill-opacity="0.92"/>
    <path d="M19 19v-2.5a5 5 0 0 1 10 0V19" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M24 23v8m0 0-3.2-3.2M24 31l3.2-3.2" stroke="#C2410C" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  `, 'compras'),

  sistema: tile('#334155', '#64748B', `
    <path d="M24 11.5l2.2 3.1 3.7-.7.9 3.6 3.5 1.4-1 3.6 2.3 2.9-2.3 2.9 1 3.6-3.5 1.4-.9 3.6-3.7-.7L24 39.3l-2.2-3.1-3.7.7-.9-3.6-3.5-1.4 1-3.6-2.3-2.9 2.3-2.9-1-3.6 3.5-1.4.9-3.6 3.7.7L24 11.5Z" fill="#fff" fill-opacity="0.9"/>
    <circle cx="24" cy="25.4" r="5" fill="#334155"/>
    <circle cx="24" cy="25.4" r="2.2" fill="#94A3B8"/>
  `, 'sistema'),

  contabilidad: tile('#0F766E', '#10B981', `
    <rect x="13" y="11" width="22" height="26" rx="3.5" fill="#fff" fill-opacity="0.92"/>
    <rect x="17" y="15.5" width="14" height="5" rx="1.5" fill="#0F766E"/>
    <circle cx="19" cy="25.5" r="1.7" fill="#0F766E"/>
    <circle cx="24" cy="25.5" r="1.7" fill="#0F766E"/>
    <circle cx="29" cy="25.5" r="1.7" fill="#10B981"/>
    <circle cx="19" cy="30.5" r="1.7" fill="#0F766E"/>
    <circle cx="24" cy="30.5" r="1.7" fill="#0F766E"/>
    <rect x="27.3" y="28.8" width="3.4" height="3.4" rx="1" fill="#F59E0B"/>
  `, 'contabilidad'),

  contactos: tile('#0284C7', '#38BDF8', `
    <rect x="11" y="13" width="26" height="22" rx="4" fill="#fff" fill-opacity="0.92"/>
    <circle cx="20" cy="22" r="4" fill="#0284C7"/>
    <path d="M14.5 31c.8-3 2.9-4.5 5.5-4.5s4.7 1.5 5.5 4.5" fill="#0284C7"/>
    <path d="M28.5 21h5M28.5 25.5h5M28.5 30h3.5" stroke="#0EA5E9" stroke-width="2.1" stroke-linecap="round"/>
  `, 'contactos'),

  mensajes: tile('#7C3AED', '#EC4899', `
    <path d="M12 16a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4h-9l-5.5 4.2A.8.8 0 0 1 14 32.5V29h-2a0 0 0 0 1 0 0V16Z" fill="#fff" fill-opacity="0.95"/>
    <circle cx="19" cy="20.5" r="1.8" fill="#7C3AED"/>
    <circle cx="24" cy="20.5" r="1.8" fill="#A855F7"/>
    <circle cx="29" cy="20.5" r="1.8" fill="#EC4899"/>
    <path d="M31 24h3a3 3 0 0 1 3 3v8.5l-3.5-2.5H28a3 3 0 0 1-3-3v-1" fill="#FDE047" fill-opacity="0.92"/>
  `, 'mensajes'),

  correo: tile('#2563EB', '#60A5FA', `
    <rect x="11" y="14" width="26" height="20" rx="3.5" fill="#fff" fill-opacity="0.94"/>
    <path d="M12.5 16l11.5 8.8L35.5 16" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <path d="M12.5 32l7.5-7M35.5 32l-7.5-7" stroke="#93C5FD" stroke-width="2" stroke-linecap="round"/>
  `, 'correo'),

  crm: tile('#E11D48', '#FB7185', `
    <path d="M12 14h24l-9.2 11.2V34l-5.6 2.8V25.2L12 14Z" fill="#fff" fill-opacity="0.94"/>
    <rect x="16" y="17" width="16" height="2.4" rx="1.2" fill="#FDA4AF"/>
    <circle cx="34" cy="31" r="4.5" fill="#FDE047"/>
  `, 'crm'),

  inventario: tile('#B45309', '#F59E0B', `
    <path d="M24 11l12 6.8v12.4L24 37l-12-6.8V17.8L24 11Z" fill="#fff" fill-opacity="0.92"/>
    <path d="M24 11l12 6.8-12 6.8-12-6.8L24 11Z" fill="#FDE68A"/>
    <path d="M24 24.6V37" stroke="#B45309" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M18 14.4l12 6.8" stroke="#D97706" stroke-width="2.2" stroke-linecap="round"/>
  `, 'inventario'),

  legal: tile('#1E3A5F', '#475569', `
    <path d="M24 12v23M16 35h16" stroke="#FCD34D" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M13 17h22" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M13 17l-3.5 8h7L13 17ZM35 17l-3.5 8h7L35 17Z" fill="#fff" fill-opacity="0.9"/>
    <circle cx="24" cy="12" r="2.2" fill="#FCD34D"/>
  `, 'legal'),

  produccion: tile('#0E7490', '#22D3EE', `
    <path d="M11 35V22l8 5v-5l8 5V15l10-2v22H11Z" fill="#fff" fill-opacity="0.93"/>
    <rect x="16" y="28.5" width="4" height="6.5" rx="1" fill="#0E7490"/>
    <rect x="24" y="28.5" width="4" height="6.5" rx="1" fill="#0E7490"/>
    <circle cx="32.5" cy="21" r="2.2" fill="#FDE047"/>
  `, 'produccion'),

  proyectos: tile('#4338CA', '#818CF8', `
    <rect x="11" y="13" width="7.5" height="22" rx="2.5" fill="#fff" fill-opacity="0.95"/>
    <rect x="20.25" y="13" width="7.5" height="15" rx="2.5" fill="#C7D2FE"/>
    <rect x="29.5" y="13" width="7.5" height="19" rx="2.5" fill="#FDE047"/>
    <rect x="12.5" y="16" width="4.5" height="2" rx="1" fill="#4338CA"/>
    <rect x="21.75" y="16" width="4.5" height="2" rx="1" fill="#4338CA"/>
  `, 'proyectos'),

  pos: tile('#0D9488', '#2DD4BF', `
    <rect x="11" y="12" width="26" height="18" rx="3" fill="#fff" fill-opacity="0.94"/>
    <rect x="14.5" y="15.5" width="19" height="11" rx="1.5" fill="#0F766E"/>
    <path d="M18 22.5l3-3 2.5 2 4-4" stroke="#5EEAD4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M16 34.5h16" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <rect x="21.5" y="30" width="5" height="4.5" fill="#CCFBF1"/>
  `, 'pos'),

  rrhh: tile('#9333EA', '#C084FC', `
    <circle cx="24" cy="18.5" r="4.8" fill="#fff" fill-opacity="0.95"/>
    <path d="M15 33.5c1-4.8 4.4-7.5 9-7.5s8 2.7 9 7.5" fill="#fff" fill-opacity="0.95"/>
    <circle cx="14.5" cy="21" r="3" fill="#E9D5FF"/>
    <circle cx="33.5" cy="21" r="3" fill="#E9D5FF"/>
  `, 'rrhh'),

  tesoreria: tile('#15803D', '#4ADE80', `
    <rect x="11" y="16" width="26" height="17" rx="3.5" fill="#fff" fill-opacity="0.94"/>
    <circle cx="24" cy="24.5" r="4.5" fill="#15803D"/>
    <circle cx="24" cy="24.5" r="2" fill="#FDE047"/>
    <path d="M15 20h2M31 29h2" stroke="#16A34A" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M16 13.5h16" stroke="#BBF7D0" stroke-width="2.4" stroke-linecap="round"/>
  `, 'tesoreria'),

  ventas: tile('#1D4ED8', '#38BDF8', `
    <rect x="12" y="25" width="5.5" height="10" rx="1.8" fill="#BAE6FD"/>
    <rect x="21.25" y="19" width="5.5" height="16" rx="1.8" fill="#fff" fill-opacity="0.95"/>
    <rect x="30.5" y="13" width="5.5" height="22" rx="1.8" fill="#FDE047"/>
    <path d="M13 21l8-6 6 2 8-6" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  `, 'ventas'),
});
