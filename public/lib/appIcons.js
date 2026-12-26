/**
 * Íconos SVG de identidad por aplicación (estilo flat geométrico duotono:
 * fondos planos sobrios por módulo, siluetas en blanco roto y un tinte claro).
 * Todos llevan aria-hidden="true" y escalan de 18px (menú) a 56px (launcher).
 */

const FG = '#F1F5F9';

const tile = (bg, body) => `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect width="48" height="48" rx="12" fill="${bg}"/>
  ${body}
</svg>`;

export const APP_ICONS = Object.freeze({
  canales: tile('#3E5A82', `
    <circle cx="24" cy="24" r="11" stroke="${FG}" stroke-width="2.4" fill="#93B4D8" fill-opacity="0.28"/>
    <ellipse cx="24" cy="24" rx="5.2" ry="11" stroke="${FG}" stroke-width="2"/>
    <path d="M13.5 21h21M13.5 27h21" stroke="${FG}" stroke-width="1.9" stroke-linecap="round"/>
    <circle cx="33" cy="14" r="3.6" fill="#C7DCF2"/>
  `),

  compras: tile('#B86D43', `
    <path d="M14 19h20l-1.8 14.5a2.4 2.4 0 0 1-2.4 2.1H18.2a2.4 2.4 0 0 1-2.4-2.1L14 19Z" fill="${FG}"/>
    <path d="M19 19v-2.4a5 5 0 0 1 10 0V19" stroke="#F0C7AE" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M24 23v8m0 0-3-3m3 3 3-3" stroke="#B86D43" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  `),

  sistema: tile('#475569', `
    <path d="M24 11.5l2.2 3.1 3.7-.7.9 3.6 3.5 1.4-1 3.6 2.3 2.9-2.3 2.9 1 3.6-3.5 1.4-.9 3.6-3.7-.7L24 39.3l-2.2-3.1-3.7.7-.9-3.6-3.5-1.4 1-3.6-2.3-2.9 2.3-2.9-1-3.6 3.5-1.4.9-3.6 3.7.7L24 11.5Z" fill="${FG}"/>
    <circle cx="24" cy="25.4" r="5.2" fill="#475569"/>
    <circle cx="24" cy="25.4" r="2.3" fill="#CBD5E1"/>
  `),

  contabilidad: tile('#3E7A62', `
    <rect x="11.5" y="11" width="16.5" height="22.5" rx="2.5" fill="#B6DACB"/>
    <path d="M15 16h9.5M15 20.5h9.5M15 25h6" stroke="#3E7A62" stroke-width="2" stroke-linecap="round"/>
    <rect x="21" y="16" width="15.5" height="21" rx="2.5" fill="${FG}"/>
    <rect x="24" y="19.5" width="9.5" height="4.2" rx="1" fill="#3E7A62"/>
    <rect x="24" y="26.2" width="2.4" height="2.4" rx="0.6" fill="#3E7A62"/>
    <rect x="27.6" y="26.2" width="2.4" height="2.4" rx="0.6" fill="#3E7A62"/>
    <rect x="31.2" y="26.2" width="2.4" height="2.4" rx="0.6" fill="#6BA88E"/>
    <rect x="24" y="30" width="2.4" height="2.4" rx="0.6" fill="#3E7A62"/>
    <rect x="27.6" y="30" width="2.4" height="2.4" rx="0.6" fill="#3E7A62"/>
    <rect x="31.2" y="30" width="2.4" height="2.4" rx="0.6" fill="#6BA88E"/>
  `),

  contactos: tile('#3A6F8E', `
    <rect x="11" y="13.5" width="26" height="21" rx="3.5" fill="${FG}"/>
    <circle cx="19.5" cy="21.5" r="3.6" fill="#3A6F8E"/>
    <path d="M14.5 30c.7-2.8 2.6-4.1 5-4.1s4.3 1.3 5 4.1" fill="#3A6F8E"/>
    <path d="M28.2 20.5h5.2M28.2 24.5h5.2M28.2 28.5h3.5" stroke="#85B3CC" stroke-width="2.1" stroke-linecap="round"/>
  `),

  mensajes: tile('#6B568E', `
    <path d="M12 15.5a3.5 3.5 0 0 1 3.5-3.5h13a3.5 3.5 0 0 1 3.5 3.5v8.5a3.5 3.5 0 0 1-3.5 3.5h-8l-5 4a.7.7 0 0 1-1.1-.5v-3.5H12V15.5Z" fill="${FG}"/>
    <circle cx="18.2" cy="19.8" r="1.7" fill="#6B568E"/>
    <circle cx="22.8" cy="19.8" r="1.7" fill="#6B568E"/>
    <circle cx="27.4" cy="19.8" r="1.7" fill="#9E89BF"/>
    <path d="M30 22.5h3.2a2.8 2.8 0 0 1 2.8 2.8v8.2L32.8 31H27a2.8 2.8 0 0 1-2.8-2.8v-.7H30v-5Z" fill="#C9BCE0"/>
  `),

  correo: tile('#4A6898', `
    <rect x="11" y="14.5" width="26" height="19" rx="3" fill="${FG}"/>
    <path d="M12.5 16.5l11.5 8.5 11.5-8.5" stroke="#4A6898" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <path d="M12.5 31.5l7.2-6.5M35.5 31.5l-7.2-6.5" stroke="#9DB4D6" stroke-width="2" stroke-linecap="round"/>
  `),

  crm: tile('#8F4E5E', `
    <path d="M12 14h24l-9.2 11v8.8l-5.6 2.8V25L12 14Z" fill="${FG}"/>
    <rect x="16" y="16.8" width="16" height="2.4" rx="1.2" fill="#D4A6B1"/>
    <circle cx="33.5" cy="30.5" r="3.6" fill="#D4A6B1"/>
  `),

  inventario: tile('#B97B4A', `
    <path d="M24 11.5l11.5 6.4v12.2L24 36.5 12.5 30.1V17.9L24 11.5Z" fill="${FG}"/>
    <path d="M24 11.5l11.5 6.4L24 24.3 12.5 17.9 24 11.5Z" fill="#F0D0B4"/>
    <path d="M24 24.3v12.2" stroke="#B97B4A" stroke-width="2"/>
    <path d="M18.2 14.7l11.5 6.4" stroke="#B97B4A" stroke-width="2.1" stroke-linecap="round"/>
    <path d="M24 24.3l11.5-6.4v12.2L24 36.5V24.3Z" fill="#E3BA96"/>
  `),

  legal: tile('#3E4D63', `
    <path d="M24 12v22.5M16 34.5h16" stroke="#B8C4D4" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M13 17.5h22" stroke="${FG}" stroke-width="2.3" stroke-linecap="round"/>
    <path d="M13 17.5l-3.4 7.8h6.8L13 17.5ZM35 17.5l-3.4 7.8h6.8L35 17.5Z" fill="${FG}"/>
    <circle cx="24" cy="12" r="2.2" fill="#B8C4D4"/>
  `),

  produccion: tile('#2C6F7A', `
    <path d="M11 35V22l7.5 4.8V22l7.5 4.8V14.5h4.2L31 24l6-2v13H11Z" fill="${FG}"/>
    <rect x="29.5" y="13.5" width="7.5" height="21.5" rx="1.2" fill="#B0D5DB"/>
    <path d="M11 35V22l7.5 4.8V22l7.5 4.8V22l4.5 2.8V35H11Z" fill="${FG}"/>
    <rect x="15" y="28.5" width="4" height="6.5" rx="0.8" fill="#2C6F7A"/>
    <rect x="22" y="28.5" width="4" height="6.5" rx="0.8" fill="#2C6F7A"/>
    <rect x="31.5" y="18" width="3.5" height="2.4" rx="0.6" fill="#2C6F7A"/>
    <rect x="31.5" y="23" width="3.5" height="2.4" rx="0.6" fill="#2C6F7A"/>
  `),

  proyectos: tile('#4E568C', `
    <rect x="11" y="13.5" width="7.2" height="21" rx="2.2" fill="${FG}"/>
    <rect x="20.4" y="13.5" width="7.2" height="14.5" rx="2.2" fill="#B9BEE0"/>
    <rect x="29.8" y="13.5" width="7.2" height="18.5" rx="2.2" fill="#D5D9EE"/>
    <rect x="12.6" y="16.5" width="4" height="2" rx="1" fill="#4E568C"/>
    <rect x="22" y="16.5" width="4" height="2" rx="1" fill="#4E568C"/>
  `),

  pos: tile('#2F7A72', `
    <rect x="11" y="12.5" width="26" height="17.5" rx="2.8" fill="${FG}"/>
    <rect x="14.5" y="16" width="19" height="10.5" rx="1.4" fill="#2F7A72"/>
    <path d="M18 22.8l3-3 2.4 2 4-4" stroke="#B3DAD5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M16.5 34.5h15" stroke="${FG}" stroke-width="2.8" stroke-linecap="round"/>
    <rect x="21.5" y="30" width="5" height="4.5" fill="#B3DAD5"/>
  `),

  rrhh: tile('#705184', `
    <circle cx="24" cy="18.5" r="4.6" fill="${FG}"/>
    <path d="M15 33c1-4.6 4.4-7.2 9-7.2s8 2.6 9 7.2" fill="${FG}"/>
    <circle cx="14.8" cy="21" r="2.8" fill="#C9B7D6"/>
    <circle cx="33.2" cy="21" r="2.8" fill="#C9B7D6"/>
  `),

  tesoreria: tile('#3E7354', `
    <rect x="11" y="16.5" width="26" height="16.5" rx="3" fill="${FG}"/>
    <circle cx="24" cy="24.8" r="4.4" fill="#3E7354"/>
    <circle cx="24" cy="24.8" r="1.9" fill="#B8D8C5"/>
    <path d="M15 20.5h2M31 29h2" stroke="#76A88A" stroke-width="2.1" stroke-linecap="round"/>
    <path d="M16.5 13.5h15" stroke="#B8D8C5" stroke-width="2.3" stroke-linecap="round"/>
  `),

  ventas: tile('#4E6E8A', `
    <rect x="12" y="25" width="5.4" height="10" rx="1.4" fill="#C1D2E1"/>
    <rect x="21.3" y="19.5" width="5.4" height="15.5" rx="1.4" fill="#DCE6EF"/>
    <rect x="30.6" y="14.5" width="5.4" height="20.5" rx="1.4" fill="${FG}"/>
    <path d="M13 21.5l7.8-6 6 2 8.2-6" stroke="${FG}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M31.5 11.2h3.8V15" stroke="${FG}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
  `),
});
