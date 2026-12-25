'use strict';

const workshop = {
  id: 'workshop', name: 'Mi taller', asset: 'Vehículo', currency: 'CRC',
  products: true, services: true, delivery: true,
  stages: ['Pendiente de ingreso', 'Recibido en taller', 'En rectificación', 'Listo para entregar', 'Finalizado'],
  catalog: [
    { name: 'Fibras de freno', type: 'products', price: '' },
    { name: 'Fibras de clutch', type: 'products', price: '' },
    { name: 'Rectificación de piezas', type: 'services', price: '' }
  ],
  cases: [], next: 1
};
const base = { active: workshop.id, profiles: [workshop] };
let state = structuredClone(base);
let revision = 0;
let shared = false;
let saving = false;
let pendingRevision = 0;
let events;
let page = 'home';
let selected = null;
let query = '';
let noticeTimer;
const main = document.querySelector('#main');
const dialog = document.querySelector('#dialog');
const stagesDelivery = ['Pendiente', 'Asignado', 'En ruta', 'Completado'];
const pages = [
  ['home', '▦', 'Resumen'], ['cases', '▤', 'Solicitudes'], ['delivery', '↗', 'Mensajería'],
  ['billing', '◉', 'Facturación y cobro'], ['settings', '⚙', 'Configuración']
];
const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const profile = () => state.profiles.find(item => item.id === state.active);
const ticket = () => profile().cases.find(item => item.id === selected);
const formatDate = date => date ? new Date(date).toLocaleString('es-CR', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const money = value => new Intl.NumberFormat('es-CR', {
  style: 'currency', currency: profile().currency, minimumFractionDigits: 2, maximumFractionDigits: 2
}).format(value / 100);
const toCents = value => Math.round(Number(value) * 100);
const total = item => item.lines.reduce((sum, line) => sum + line.qty * line.cents, 0);
const paid = item => item.payments.reduce((sum, payment) => sum + payment.cents, 0);
const balance = item => item.quote === 'Aceptada' ? total(item) - paid(item) : 0;
const note = (item, text) => item.history.unshift({ text, at: new Date().toISOString() });
const tag = text => '<span class="chip">' + e(text) + '</span>';
const button = (action, label, style = '', id = '') =>
  '<button type="button" class="btn ' + style + '" data-action="' + action + '" data-id="' + e(id) + '">' + e(label) + '</button>';
const empty = text => '<p class="empty">' + e(text) + '</p>';
const input = (name, label, value = '', attrs = '') =>
  '<label>' + e(label) + '<input name="' + name + '" value="' + e(value) + '" ' + attrs + '></label>';
const area = (name, label, value = '') =>
  '<label class="wide">' + e(label) + '<textarea name="' + name + '">' + e(value) + '</textarea></label>';
const select = (name, label, options, value) =>
  '<label>' + e(label) + '<select name="' + name + '">' + options.map(([key, caption]) =>
    '<option value="' + e(key) + '"' + (key === value ? ' selected' : '') + '>' + e(caption) + '</option>').join('') + '</select></label>';
const sameOptions = values => values.map(value => [value, value]);
const fields = content => '<div class="fields">' + content + '</div>';
const title = (heading, subtitle, action = '') =>
  '<header class="top"><div><span class="kicker">' + e(profile().name) + '</span><h1>' + e(heading) +
  '</h1><p>' + e(subtitle) + '</p></div>' + action + '</header>';
const panel = (heading, body, action = '') =>
  '<section class="panel"><div class="section-head"><h2>' + e(heading) + '</h2>' + action + '</div>' + body + '</section>';
const detail = entries => '<dl>' + entries.map(([key, value]) => '<dt>' + e(key) + '</dt><dd>' + e(value || '—') + '</dd>').join('') + '</dl>';
const modes = p => [
  ...(p.products ? [['products', 'Productos']] : []),
  ...(p.services ? [['services', 'Servicios']] : []),
  ...(p.products && p.services ? [['both', 'Productos y servicios']] : [])
];
const typeLabel = { products: 'Productos', services: 'Servicios', both: 'Productos y servicios' };
const movementLabel = { pickup: 'Recogida', delivery: 'Entrega' };

function announce(message) {
  const notice = document.querySelector('#notice');
  notice.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 4500);
}

async function request(path, options) {
  const response = await fetch(path, {
    ...options, headers: options?.body ? { 'Content-Type': 'application/json' } : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
  return body;
}

function connection(text) {
  document.querySelector('#connection').textContent = text;
}

async function commit(change) {
  if (!shared || saving) throw new Error('Espera a que termine la conexión o el guardado actual.');
  if (pendingRevision > revision) throw new Error('Otro equipo cambió los datos. Conserva tu texto y vuelve a abrir el formulario.');
  const previous = structuredClone(state);
  const previousPage = page;
  const previousSelected = selected;
  change();
  saving = true;
  try {
    const updated = await request('/api/state', {
      method: 'PUT', body: JSON.stringify({ revision, profiles: state.profiles })
    });
    revision = updated.revision;
  } catch (error) {
    state = previous;
    page = previousPage;
    selected = previousSelected;
    if (error.status === 409) {
      pendingRevision = Math.max(pendingRevision, revision + 1);
      throw new Error('Otro equipo guardó primero. Conserva tu texto, cierra el formulario y vuelve a abrirlo.');
    }
    if (error.status === 401) {
      throw new Error('La sesión caducó. Conserva tu texto y vuelve a cargar la página para iniciar sesión.');
    }
    throw new Error('No se confirmó el guardado. Revisa la conexión y el estado de la solicitud antes de reintentar.', { cause: error });
  } finally {
    saving = false;
    refreshPending();
  }
}

function modal(heading, content, handler, label = 'Guardar') {
  dialog.innerHTML = '<form class="form"><div class="section-head"><h2>' + e(heading) + '</h2>' +
    button('close', 'Cerrar') + '</div>' + content + '<p class="error" role="alert"></p><div class="actions">' +
    button('close', 'Cancelar') + '<button class="btn primary" type="submit">' + e(label) + '</button></div></form>';
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const controls = Array.from(event.currentTarget.querySelectorAll('button'));
    controls.forEach(control => { control.disabled = true; });
    try {
      let result;
      await commit(() => { result = handler(data); });
      dialog.close();
      render();
      announce(result || 'Cambios guardados.');
    } catch (error) {
      if (dialog.open) dialog.querySelector('.error').textContent = error.message;
      else announce(error.message);
      // Reload the editor after a failed write, since its handler references the previous record.
      if (pendingRevision <= revision && error.cause) {
        pendingRevision = revision + 1;
      }
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  };
  if (!dialog.open) dialog.showModal();
}

function nextStep(item) {
  if (item.closed) return 'Cerrada';
  if (item.moves.pickup && item.moves.pickup.status !== 'Completado') return 'Recogida · ' + item.moves.pickup.status;
  if (item.quote !== 'Aceptada') return item.quote === 'Enviada' ? 'Esperando aprobación' : 'Preparar cotización';
  if (item.stage && item.stage !== item.stages.at(-1)) return item.stage;
  if (item.moves.delivery && item.moves.delivery.status !== 'Completado') return 'Entrega · ' + item.moves.delivery.status;
  if (!item.invoice) return 'Registrar factura';
  return balance(item) ? 'Cobro pendiente' : 'Lista para cerrar';
}

function card(item, status = nextStep(item)) {
  return '<article class="record"><div class="line"><strong>' + e(item.id + ' · ' + item.customer) +
    '</strong>' + tag(status) + '</div><p>' + e([item.subject, item.phone].filter(Boolean).join(' · ')) +
    '</p>' + button('open', 'Abrir solicitud', '', item.id) + '</article>';
}
const stack = (html, fallback) => html.length ? '<div class="stack">' + html.join('') + '</div>' : empty(fallback);

function home() {
  const { cases, delivery } = profile();
  const open = cases.filter(item => !item.closed);
  const trips = cases.flatMap(item => Object.values(item.moves)).filter(move => move.status !== 'Completado');
  const metrics = [
    ['Solicitudes activas', open.length], ['Por aprobar', cases.filter(item => item.quote === 'Enviada' && !item.closed).length],
    ...(delivery || trips.length ? [['Viajes pendientes', trips.length]] : []),
    ['Saldo por cobrar', money(cases.reduce((sum, item) => sum + balance(item), 0))]
  ];
  const events = cases.flatMap(item => item.history.map(event => ({ ...event, id: item.id })))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
  return title('Operaciones', 'Gestiona cada solicitud desde la llamada hasta el cobro.', button('new', '+ Registrar llamada', 'primary')) +
    '<section class="hero"><div class="line"><div><span class="kicker">Recepción</span><h2>¿Qué necesita el cliente?</h2>' +
    '<p>Registra el contacto y el motivo. La misma solicitud reúne los viajes, la cotización y los pagos.</p></div></div></section>' +
    '<div class="metrics">' + metrics.map(([label, value]) => '<div class="metric"><span>' + label +
      '</span><strong>' + e(value) + '</strong></div>').join('') + '</div>' +
    '<div class="split">' + panel('Solicitudes abiertas', stack(open.slice(0, 6).map(item => card(item)), 'Registra la primera llamada para iniciar.'), button('page', 'Ver todas', '', 'cases')) +
    panel('Actividad reciente', stack(events.map(event => '<div class="event"><strong>' + e(event.id) + '</strong><p>' +
      e(event.text) + '</p><small class="muted">' + e(formatDate(event.at)) + '</small></div>'), 'Aquí aparecerán los cambios de estado.')) + '</div>';
}

function caseList() {
  return title('Solicitudes', 'Busca por folio, cliente, teléfono o motivo.', button('new', '+ Registrar llamada', 'primary')) +
    panel('Todas las solicitudes', '<div id="case-results"></div>', '<input class="search" id="search" type="search" aria-label="Buscar solicitudes" placeholder="Buscar solicitudes…" value="' + e(query) + '">');
}

function updateSearch() {
  const target = document.querySelector('#case-results');
  if (!target) return;
  const normalize = value => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  target.innerHTML = stack(profile().cases.filter(item =>
    normalize([item.id, item.customer, item.phone, item.subject, item.asset].join(' ')).includes(normalize(query.trim()))
  ).map(item => card(item)), 'No hay solicitudes para esta búsqueda.');
}

function deliveryPage() {
  const trips = profile().cases.flatMap(item => Object.entries(item.moves).map(([kind, move]) => ({ item, kind, move })))
    .sort((a, b) => (a.move.status === 'Completado') - (b.move.status === 'Completado') ||
      (a.move.when || '\uffff').localeCompare(b.move.when || '\uffff'));
  return title('Mensajería', 'Asigna y confirma recogidas y entregas.') + panel('Viajes', stack(trips.map(({ item, kind, move }) =>
    '<div class="record"><div class="line"><strong>' + e(item.id + ' · ' + movementLabel[kind] + ' · ' + item.customer) +
    '</strong>' + tag(move.status) + '</div><p>' + [move.courier || 'Sin asignar', formatDate(move.when), move.address].map(e).join(' · ') +
    '</p>' + button('open', 'Abrir solicitud', '', item.id) + '</div>'), 'Programa una recogida o entrega desde una solicitud.'));
}

function billingPage() {
  const cases = profile().cases.filter(item => item.quote === 'Aceptada');
  const pending = cases.filter(item => !item.invoice || balance(item) > 0);
  return title('Facturación y cobro', 'Revisa cotizaciones aceptadas, facturas externas y saldos.') +
    panel('Pendientes', stack(pending.map(item => card(item,
      (item.invoice ? 'Facturada' : 'Por facturar') + ' · Saldo ' + money(balance(item)))), 'No hay facturas ni cobros pendientes.')) +
    panel('Facturados y cobrados', stack(cases.filter(item => item.invoice && balance(item) === 0).map(item => card(item, item.invoice.ref)), 'Todavía no hay solicitudes facturadas y cobradas.'));
}

function renderCase(item) {
  const locked = item.closed;
  const trips = Object.entries(movementLabel).filter(([kind]) => item.moves[kind] || profile().delivery);
  const movements = trips.map(([kind, label]) => {
    const move = item.moves[kind];
    return '<div class="record"><div class="line"><strong>' + label + '</strong>' + tag(move?.status || 'Sin programar') +
      '</div>' + (move ? detail([['Mensajero', move.courier], ['Fecha y hora', formatDate(move.when)],
        ['Dirección', move.address], ['Confirmación', move.proof]]) : '') +
      (!locked ? button('move', move ? 'Actualizar' : 'Programar', '', kind) : '') + '</div>';
  });
  const quoteActions = locked ? '' : '<div class="actions">' +
    (!item.invoice && !item.payments.length ? button('quote', 'Editar cotización') : '') +
    (item.lines.length && item.quote === 'Borrador' ? button('quote-status', 'Marcar comunicada', '', 'Enviada') : '') +
    (item.quote === 'Enviada' ? button('quote-status', 'Registrar aprobación', 'primary', 'Aceptada') +
      button('quote-status', 'Registrar rechazo', '', 'Rechazada') : '') + '</div>';
  return title(item.id + ' · ' + item.customer, item.subject, button('page', 'Volver a solicitudes', '', 'cases')) +
    '<div class="detail split"><div>' + panel('Datos de la llamada',
      detail([['Teléfono', item.phone], [item.assetLabel, item.asset], ['Modalidad', typeLabel[item.type]], ['Notas', item.notes]]),
      locked ? tag('Cerrada') : button('contact', 'Editar datos')) +
    (item.stage ? panel('Seguimiento del servicio', detail([['Etapa', item.stage], ['Notas del trabajo', item.work]]),
      locked ? '' : button('service', 'Actualizar etapa')) : '') +
    (trips.length ? panel('Mensajería', stack(movements, 'Sin viajes.')) : '') +
    panel('Cotización', stack(item.lines.map(line => '<div class="line record"><strong>' + e(line.name) +
      '</strong><span>' + e(line.qty + ' × ' + money(line.cents)) + '</span></div>'), 'Agrega productos o servicios para cotizar.') +
      '<p><strong>Total ' + e(money(total(item))) + '</strong></p>' + quoteActions, tag(item.quote)) +
    panel('Facturación y cobro', detail([['Factura externa', item.invoice?.ref],
      ['Fecha de factura', item.invoice?.date], ['Pagado', money(paid(item))],
      ['Saldo', item.quote === 'Aceptada' ? money(balance(item)) : 'Pendiente de aprobación']]) +
      stack(item.payments.map(payment => '<div class="record">' + e([money(payment.cents), payment.method,
        payment.ref, formatDate(payment.at)].filter(Boolean).join(' · ')) + '</div>'), 'Sin pagos registrados.') +
      (!locked && item.quote === 'Aceptada' ? '<p class="actions">' + button('invoice', item.invoice ? 'Editar factura' : 'Registrar factura') +
        (balance(item) > 0 ? button('pay', 'Registrar pago', 'primary') : '') + '</p>' : '')) +
    '</div><div>' + panel('Próxima acción', '<p>' + e(nextStep(item)) + '</p>' +
      (!locked && nextStep(item) === 'Lista para cerrar' ? button('finish', 'Cerrar solicitud', 'primary') : '') +
      (!locked && item.quote === 'Rechazada' && !item.payments.length && !item.invoice &&
        Object.values(item.moves).every(move => move.status === 'Completado') ?
        button('finish', 'Cerrar sin venta') : '')) +
    panel('Historial', stack(item.history.map(event => '<div class="event"><strong>' + e(event.text) +
      '</strong><p>' + e(formatDate(event.at)) + '</p></div>'), 'Sin actividad.'),
      locked ? '' : button('log', 'Anotar contacto')) + '</div></div>';
}

function settings() {
  const p = profile();
  return title('Configuración', 'Ajusta el nombre, los módulos y el catálogo para cada negocio.', button('profile', '+ Nuevo negocio', 'primary')) +
    panel('Perfil del negocio', detail([['Nombre', p.name], ['Unidad de seguimiento', p.asset], ['Moneda', p.currency],
      ['Módulos', [p.products && 'Productos', p.services && 'Servicios', p.delivery && 'Mensajería'].filter(Boolean).join(', ')],
      ['Etapas', p.services ? p.stages.join(' → ') : '—']]), button('profile', 'Editar perfil', '', p.id)) +
    panel('Catálogo', stack(p.catalog.map((line, index) => '<div class="record line"><div><strong>' + e(line.name) +
      '</strong><p>' + e(typeLabel[line.type] + ' · ' + (line.price === '' ? 'Precio por cotizar' : money(toCents(line.price)))) +
      '</p></div>' + button('catalog', 'Editar', '', index) + '</div>'), 'Agrega los productos o servicios del negocio.'),
      button('catalog', '+ Agregar concepto')) +
    panel('Datos y pruebas', '<p class="muted">Exporta los datos del espacio activo o practica en un espacio separado con datos ficticios.</p><div class="actions">' +
      button('backup', 'Exportar JSON') + button('demo', 'Abrir demostración') + '</div>');
}

function render() {
  const p = profile();
  document.querySelector('#brand').textContent = p.name;
  document.querySelector('#profile').innerHTML = state.profiles.map(entry =>
    '<option value="' + e(entry.id) + '"' + (entry.id === p.id ? ' selected' : '') + '>' + e(entry.name) + '</option>').join('');
  document.querySelector('#nav').innerHTML = pages.filter(([id]) =>
    id !== 'delivery' || p.delivery || p.cases.some(item => Object.keys(item.moves).length)
  ).map(([id, icon, label]) => '<button type="button" data-action="page" data-id="' + id + '"' +
    (id === page || (id === 'cases' && page === 'detail') ? ' aria-current="page"' : '') +
    '><span aria-hidden="true">' + icon + '</span>' + label + '</button>').join('');
  const views = { home, cases: caseList, delivery: deliveryPage, billing: billingPage, settings, detail: () => renderCase(ticket()) };
  main.innerHTML = views[page]();
  updateSearch();
}

function required(data, key, label) {
  const value = String(data.get(key) ?? '').trim();
  if (!value) throw new Error('Completa ' + label + '.');
  return value;
}
const get = (data, key) => String(data.get(key) ?? '').trim();
const check = (key, text, checked) => '<label class="check"><input type="checkbox" name="' +
  key + '"' + (checked ? ' checked' : '') + '>' + e(text) + '</label>';

function contactForm(item) {
  const p = profile();
  modal(item ? 'Editar datos de la llamada' : 'Registrar llamada',
    fields(input('customer', 'Cliente o empresa', item?.customer, 'required maxlength="100"') +
      input('phone', 'Teléfono', item?.phone, 'required type="tel" maxlength="40"') +
      (item ? '' : select('type', 'Motivo comercial', modes(p))) +
      input('asset', item?.assetLabel || p.asset, item?.asset, 'maxlength="120"') +
      '<div class="wide">' + input('subject', 'Motivo de la llamada', item?.subject, 'required maxlength="180" placeholder="Ej. Recoger dos discos y cotizar fibras de clutch"') + '</div>' +
      area('notes', 'Detalles y datos para devolución de llamada', item?.notes) +
      (!item && p.delivery ? check('pickup', 'Necesita recogida', false) : '') +
      (!item && p.delivery ? input('address', 'Dirección de recogida') : '')), data => {
    const values = {
      customer: required(data, 'customer', 'el nombre'), phone: required(data, 'phone', 'el teléfono'),
      asset: get(data, 'asset'), subject: required(data, 'subject', 'el motivo'), notes: get(data, 'notes')
    };
    if (item) {
      Object.assign(item, values);
      note(item, 'Datos de la llamada actualizados.');
      return;
    }
    const type = get(data, 'type');
    const stages = type === 'products' ? [] : [...p.stages];
    const order = {
      ...values, id: 'SOL-' + String(p.next++).padStart(4, '0'), type, assetLabel: p.asset, stages,
      stage: stages[0], work: '', moves: {}, quote: 'Borrador', lines: [], invoice: null,
      payments: [], history: [], closed: false
    };
    note(order, 'Llamada registrada.');
    if (data.has('pickup')) {
      order.moves.pickup = { status: 'Pendiente', courier: '', when: '', address: get(data, 'address'), proof: '' };
      note(order, 'Recogida solicitada.');
    }
    p.cases.unshift(order);
    selected = order.id;
    page = 'detail';
    return 'Llamada registrada como ' + order.id + '.';
  });
}

function quoteForm(item) {
  const choices = profile().catalog.filter(line => item.type === 'both' || line.type === item.type);
  const row = (line = {}) => '<div class="q-row">' + input('name', 'Concepto', line.name, 'required maxlength="120" list="catalog-options"') +
    input('qty', 'Cantidad', line.qty ?? 1, 'type="number" min="1" max="9999" step="1" required') +
    input('price', 'Precio unitario', line.cents === undefined ? '' : line.cents / 100, 'type="number" min="0" max="999999999" step="0.01" required') +
    button('remove-line', 'Quitar') + '</div>';
  modal('Cotización', '<p class="muted">Precios finales en ' + e(profile().currency) +
    '. Guarda el total acordado con el cliente.</p><datalist id="catalog-options">' +
    choices.map(line => '<option value="' + e(line.name) + '"></option>').join('') +
    '</datalist><div id="quote-lines">' + (item.lines.length ? item.lines.map(row).join('') : row()) +
    '</div>' + button('add-line', '+ Agregar línea'), data => {
    const names = data.getAll('name');
    const prices = data.getAll('price');
    const quantities = data.getAll('qty');
    if (!names.length || names.some(name => !name.trim())) throw new Error('Agrega al menos un concepto válido.');
    item.lines = names.map((name, index) => ({ name: name.trim(), qty: Number(quantities[index]), cents: toCents(prices[index]) }));
    item.quote = 'Borrador';
    note(item, 'Cotización guardada por ' + money(total(item)) + '.');
  });
  dialog.querySelector('[data-action="add-line"]').onclick = () =>
    dialog.querySelector('#quote-lines').insertAdjacentHTML('beforeend', row());
  dialog.querySelector('#quote-lines').onchange = event => {
    if (event.target.name !== 'name') return;
    const line = choices.find(choice => choice.name === event.target.value);
    const price = event.target.closest('.q-row').querySelector('[name="price"]');
    if (line && line.price !== '' && price.value === '') price.value = line.price;
  };
}

function movementForm(item, kind) {
  const move = item.moves[kind];
  const previous = stagesDelivery.indexOf(move?.status || 'Pendiente');
  const choices = stagesDelivery.slice(previous, previous + 2);
  modal(movementLabel[kind], fields(
    select('status', 'Estado del viaje', sameOptions(choices), move?.status) +
    input('courier', 'Mensajero', move?.courier, 'maxlength="100"') +
    input('when', 'Fecha y hora acordadas', move?.when, 'type="datetime-local"') +
    area('address', 'Dirección y referencias', move?.address) +
    area('proof', 'Confirmación (persona, piezas o referencia)', move?.proof)
  ), data => {
    const status = get(data, 'status');
    const result = { status, courier: get(data, 'courier'), when: get(data, 'when'),
      address: required(data, 'address', 'la dirección'), proof: get(data, 'proof') };
    if (status !== 'Pendiente' && (!result.courier || !result.when)) throw new Error('Indica el mensajero y la fecha acordada.');
    if (status === 'Completado' && !result.proof) throw new Error('Anota quién recibió las piezas o la referencia de confirmación.');
    item.moves[kind] = result;
    note(item, movementLabel[kind] + ' · ' + status + (result.courier ? ' · ' + result.courier : ''));
  });
}

function profileForm(id) {
  const p = state.profiles.find(entry => entry.id === id);
  modal(p ? 'Editar negocio' : 'Nuevo negocio', fields(
    input('name', 'Nombre comercial', p?.name, 'required maxlength="100"') +
    input('asset', 'Unidad de seguimiento', p?.asset ?? 'Activo o caso', 'required maxlength="60"') +
    select('currency', 'Moneda', sameOptions(['CRC', 'USD', 'EUR', 'MXN', 'COP', 'GTQ', 'PAB', 'HNL', 'NIO', 'DOP', 'PEN', 'CLP', 'ARS']), p?.currency ?? 'CRC') +
    '<div></div>' + check('products', 'Ventas de productos', p?.products ?? true) +
    check('services', 'Seguimiento de servicios', p?.services ?? true) +
    check('delivery', 'Mensajería', p?.delivery ?? false) +
    area('stages', 'Etapas de servicio (una por línea)', (p?.stages ?? ['Pendiente', 'En proceso', 'Finalizado']).join('\n'))
  ), data => {
    const products = data.has('products');
    const services = data.has('services');
    const stages = [...new Set(get(data, 'stages').split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
    if (!products && !services) throw new Error('Activa productos, servicios o ambos.');
    if (services && stages.length < 2) throw new Error('Agrega al menos dos etapas distintas.');
    const currency = get(data, 'currency');
    if (p && p.currency !== currency && (p.cases.some(item => item.lines.length) ||
      p.catalog.some(line => line.price !== ''))) throw new Error('Crea otro espacio para operar en otra moneda. Ya hay precios registrados.');
    const target = p ?? { id: Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join(''), catalog: [], cases: [], next: 1 };
    Object.assign(target, { name: required(data, 'name', 'el nombre'), asset: required(data, 'asset', 'la unidad de seguimiento'),
      currency, stages, products, services, delivery: data.has('delivery') });
    if (!p) state.profiles.push(target);
    state.active = target.id;
  });
}

function catalogForm(index) {
  const p = profile();
  const entry = index === '' ? null : p.catalog[Number(index)];
  modal(entry ? 'Editar concepto' : 'Agregar al catálogo', fields(
    input('name', 'Nombre', entry?.name, 'required maxlength="120"') +
    select('type', 'Tipo', modes(p).filter(([key]) => key !== 'both'), entry?.type) +
    input('price', 'Precio de referencia (opcional)', entry?.price, 'type="number" min="0" max="999999999" step="0.01"')
  ), data => {
    const line = { name: required(data, 'name', 'el nombre'), type: get(data, 'type'), price: get(data, 'price') };
    if (p.catalog.some(other => other !== entry && other.name.toLowerCase() === line.name.toLowerCase())) {
      throw new Error('Ya existe un concepto con ese nombre.');
    }
    if (entry) Object.assign(entry, line);
    else p.catalog.push(line);
  });
}

async function sample() {
  await commit(() => {
    if (!state.profiles.some(entry => entry.id === 'demo')) {
      const demo = structuredClone(workshop);
      demo.id = 'demo';
      demo.name = 'Taller ficticio · Demostración';
      demo.next = 3;
      const common = { phone: '0000-0000', assetLabel: 'Vehículo', notes: 'Datos ficticios.', work: '',
        invoice: null, payments: [], history: [], closed: false };
      const first = { ...structuredClone(common), id: 'SOL-0001', customer: 'Taller Ejemplo', asset: 'Pickup de demostración',
        subject: 'Recoger dos discos para rectificar', type: 'services', stages: [...demo.stages], stage: demo.stages[0],
        quote: 'Borrador', lines: [], moves: { pickup: { status: 'Pendiente', courier: '', when: '',
          address: 'Dirección de demostración', proof: '' } } };
      const second = { ...structuredClone(common), id: 'SOL-0002', customer: 'Cliente Ejemplo', asset: 'Sedán de demostración',
        subject: 'Cotizar fibras de clutch', type: 'products', stages: [], moves: {}, quote: 'Enviada',
        lines: [{ name: 'Fibras de clutch', qty: 1, cents: 1250000 }] };
      note(first, 'Recogida solicitada por teléfono.');
      note(second, 'Cotización comunicada por teléfono.');
      demo.cases = [second, first];
      state.profiles.push(demo);
    }
    state.active = 'demo';
  });
  page = 'home';
  render();
}

function exportProfile() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(profile(), null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = profile().id + '-operaciones.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const actions = {
  page: id => { page = id; query = ''; render(); window.scrollTo(0, 0); },
  open: id => { selected = id; page = 'detail'; render(); window.scrollTo(0, 0); },
  new: () => contactForm(),
  contact: () => contactForm(ticket()),
  quote: () => quoteForm(ticket()),
  'remove-line': (_, target) => {
    if (dialog.querySelectorAll('.q-row').length > 1) target.closest('.q-row').remove();
  },
  'quote-status': status => {
    const item = ticket();
    modal(status === 'Enviada' ? 'Registrar comunicación de cotización' : 'Registrar respuesta del cliente',
      area('evidence', 'Canal, persona y detalle de la respuesta'), data => {
        const evidence = required(data, 'evidence', 'la confirmación del contacto');
        item.quote = status;
        note(item, 'Cotización · ' + status + ' · ' + evidence);
      });
  },
  move: kind => movementForm(ticket(), kind),
  service: () => {
    const item = ticket();
    modal('Actualizar servicio', select('stage', 'Etapa', sameOptions(item.stages), item.stage) +
      area('work', 'Notas del trabajo', item.work), data => {
      const stage = get(data, 'stage');
      if (item.moves.pickup && item.moves.pickup.status !== 'Completado' && stage !== item.stages[0]) {
        throw new Error('Confirma la recogida programada antes de avanzar el trabajo.');
      }
      item.stage = stage;
      item.work = get(data, 'work');
      note(item, 'Servicio · ' + stage);
    });
  },
  invoice: () => {
    const item = ticket();
    modal('Registrar factura emitida', '<p class="muted">Usa la referencia del comprobante emitido por tu facturador.</p>' +
      fields(input('ref', 'Número o clave', item.invoice?.ref, 'required maxlength="120"') +
        input('date', 'Fecha de emisión', item.invoice?.date, 'required type="date"')), data => {
      const ref = required(data, 'ref', 'la referencia');
      if (profile().cases.some(other => other !== item && other.invoice?.ref.toLowerCase() === ref.toLowerCase())) {
        throw new Error('Esa referencia ya está asociada a otra solicitud.');
      }
      item.invoice = { ref, date: get(data, 'date') };
      note(item, 'Factura externa registrada · ' + ref);
    });
  },
  pay: () => {
    const item = ticket();
    modal('Registrar pago recibido', '<p>Saldo actual <strong>' + e(money(balance(item))) + '</strong></p>' +
      fields(input('amount', 'Monto recibido', '', 'type="number" step="0.01" min="0.01" max="' + balance(item) / 100 + '" required') +
        select('method', 'Método', sameOptions(['Efectivo', 'Transferencia', 'SINPE Móvil', 'Tarjeta', 'Otro'])) +
        input('ref', 'Referencia o nota')), data => {
      const cents = toCents(get(data, 'amount'));
      if (!Number.isSafeInteger(cents) || cents <= 0 || cents > balance(item)) throw new Error('El importe debe ser mayor que cero y no superar el saldo.');
      const method = get(data, 'method');
      item.payments.push({ cents, method, ref: get(data, 'ref'), at: new Date().toISOString() });
      note(item, 'Pago recibido · ' + money(cents) + ' · ' + method);
    });
  },
  log: () => {
    const item = ticket();
    modal('Anotar contacto', area('message', 'Canal y motivo del contacto'), data =>
      note(item, required(data, 'message', 'la nota')));
  },
  finish: () => {
    const item = ticket();
    modal('Cerrar solicitud', area('reason', 'Resultado final o motivo del cierre'), data => {
      const reason = required(data, 'reason', 'el resultado');
      item.closed = true;
      note(item, 'Solicitud cerrada · ' + reason);
    }, 'Cerrar solicitud');
  },
  profile: profileForm,
  catalog: catalogForm,
  backup: exportProfile,
  demo: sample,
  close: () => dialog.close()
};

document.addEventListener('click', async event => {
  const target = event.target.closest('button[data-action]');
  if (!target) return;
  try { await actions[target.dataset.action]?.(target.dataset.id, target); }
  catch (error) { announce(error.message); }
});
document.addEventListener('input', event => {
  if (event.target.id !== 'search') return;
  query = event.target.value;
  updateSearch();
});
document.querySelector('#profile').addEventListener('change', event => {
  state.active = event.target.value;
  page = 'home';
  query = '';
  render();
});

let refreshing = false;
async function refreshPending() {
  if (!shared || refreshing || saving || dialog.open || pendingRevision <= revision) return;
  refreshing = true;
  let received = false;
  try {
    const update = await request('/api/state');
    if (dialog.open || saving || update.revision < revision) return;
    if (update.profiles) state.profiles = update.profiles;
    revision = update.revision;
    received = true;
    if (!profile()) { state.active = state.profiles[0].id; page = 'home'; }
    if (page === 'detail' && !ticket()) page = 'cases';
    if (document.activeElement?.id === 'search' && page === 'cases') updateSearch();
    else render();
  } catch (error) {
    connection(error.status === 401 ? 'Sesión caducada. Recarga para entrar.' : 'Reconectando al servidor…');
  } finally {
    refreshing = false;
    if (received && pendingRevision > revision) refreshPending();
  }
}

dialog.addEventListener('close', refreshPending);

async function start(update) {
  revision = update.revision;
  if (update.profiles) {
    state.profiles = update.profiles;
  } else {
    try {
      const saved = await request('/api/state', {
        method: 'PUT', body: JSON.stringify({ revision, profiles: state.profiles })
      });
      revision = saved.revision;
    } catch (error) {
      if (error.status !== 409) throw error;
      const current = await request('/api/state');
      state.profiles = current.profiles;
      revision = current.revision;
    }
  }
  if (!profile()) state.active = state.profiles[0].id;
  shared = true;
  document.querySelector('#profile').disabled = false;
  render();
  events?.close();
  events = new EventSource('/api/events');
  events.onopen = () => connection('Conectado · cambios en vivo');
  events.onmessage = event => {
    pendingRevision = Math.max(pendingRevision, Number(event.data));
    refreshPending();
  };
  events.onerror = async () => {
    connection('Reconectando al servidor…');
    try { await request('/api/state'); }
    catch (error) {
      if (error.status === 401) connection('Sesión caducada. Recarga para entrar.');
    }
  };
}

function accessForm(message = '') {
  document.querySelector('#brand').textContent = workshop.name;
  document.querySelector('#profile').disabled = true;
  connection('Acceso al servidor del taller');
  main.innerHTML = title('Acceso al taller', 'Usa la clave que aparece al iniciar la aplicación en la PC del taller.') +
    panel('Iniciar sesión', '<form id="login" class="form">' +
      input('key', 'Clave de acceso', '', 'type="password" required autocomplete="current-password"') +
      '<p class="error" role="alert">' + e(message) + '</p><div class="actions"><button class="btn primary">Entrar</button></div></form>');
  document.querySelector('#login').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const key = get(new FormData(form), 'key');
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await request('/api/login', { method: 'POST', body: JSON.stringify({ key }) });
      await start(await request('/api/state'));
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
}

request('/api/state').then(start).catch(error => {
  accessForm(error.status === 401 ? '' : 'Comprueba que el servidor del taller esté encendido.');
});
