import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerMensajesTours() {
  registerTour({
    id: 'mensajes-guia',
    category: '6. Conversaciones y Equipo',
    order: 60,
    title: 'Conversaciones, Comandos y Bot',
    description: 'Canales y directos del equipo, comandos con /, respuestas rápidas, búsqueda global y consultas al bot.',
    steps: [
      {
        id: 'msg-comandos',
        route: '/mensajes',
        placement: 'center',
        title: 'Comandos con / y respuestas rápidas',
        whatIsIt: 'Atajos al escribir: el rayito ⚡ es solo para tus respuestas rápidas (textos guardados), y al tipear / se abre el menú de comandos.',
        body: 'Desde el menú elegís /canal, /buscar, /ir, /tarea, /llamar, /video, /estado o /ia sin memorizar nada. Escribir /ayuda abre ese mismo menú y no envía ningún mensaje.',
        tip: 'Las respuestas rápidas se guardan por usuario en tu navegador y también aparecen en el menú / con su nombre.',
      },
      {
        id: 'msg-buscar',
        route: '/mensajes',
        placement: 'center',
        title: 'Buscar en todas tus conversaciones',
        whatIsIt: 'La caja “Buscar mensajes en todo…” de la lista busca en el cuerpo de los mensajes, no solo en nombres.',
        body: 'Escribí 2 o más caracteres y se abre el panel de resultados (Enter busca al instante; la ✕ vuelve a la lista). Cada resultado abre la conversación en ese mensaje. La lupa del encabezado busca solo dentro del hilo actual, con filtros desde:/hasta:/de:/tipo:.',
        tip: 'Si un mensaje no aparece, revisá que no esté eliminado (Papelera) y que sea de una conversación donde sos miembro.',
      },
      {
        id: 'msg-bot-estado',
        route: '/mensajes',
        placement: 'center',
        title: 'Bot, /estado y tu presencia',
        whatIsIt: 'Vagnora Bot responde consultas en su DM (también con barra: /stock, /resumen, /grafico flujo…), y /estado cambia tu texto libre de presencia.',
        body: 'En el DM del bot escribí consultas como stock <producto>, ventas de hoy, resumen o grafico flujo. Cada comando pide el mismo permiso que su pantalla: sin permiso, el bot lo dice en vez de mostrar el dato. Con /ia <pregunta> (si está activada) podés preguntar en lenguaje natural —ventas del mes, saldo de caja, vencimientos— y la IA consulta herramientas de solo lectura con tu permiso. Con /estado <texto> (ej. /estado hola, como va) tu equipo ve ese texto junto a tu presencia; /estado solo lo limpia. Es distinto del selector Disponible/Ocupado/Ausente de abajo.',
        tip: 'En un canal, mencioná @vagnora.bot seguido del comando para que responda ahí mismo.',
      },
    ],
  });
}
