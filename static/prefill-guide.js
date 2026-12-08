'use strict';
const prefillGuide = {
  cacheKey: '', preview: null, loading: null, node: null, scene: null, generation: 0,
  selected: '', material: '', remainingOnly: true, ghost: true, pose: null, targets: [],
};
function prefillGuideKey() {
  return state.id + ':' + (state.data.project.schematic_version || '');
}
function disposePrefillGuide() {
  prefillGuide.generation++;
  if (prefillGuide.scene) prefillGuide.pose = prefillGuide.scene.pose();
  prefillGuide.scene?.dispose();
  prefillGuide.scene = null;
  prefillGuide.node = null;
}
function prefillGuideMarkup() {
  const items = state.data.prefill_materials || [];
  if (!items.some(item => String(item.id) === prefillGuide.material)) prefillGuide.material = '';
  return `<section id="prefill-guide" class="prefill-guide" aria-label="Заполнение контейнеров на схеме"><div class="prefill-guide-toolbar"><label>Что загружаем<select id="guide-material"><option value="">Все предметы</option>${items.filter(item => item.required > 0).map(item => `<option value="${item.id}" ${String(item.id) === prefillGuide.material ? 'selected' : ''}>${esc(collectionItemLabel(item))}</option>`).join('')}</select></label><label class="check"><input id="guide-remaining" type="checkbox" ${prefillGuide.remainingOnly ? 'checked' : ''}>Только незаполненные</label><label class="check"><input id="guide-ghost" type="checkbox" ${prefillGuide.ghost ? 'checked' : ''}>Просвечивать постройку</label></div><div class="prefill-guide-layout"><div class="prefill-guide-visual"><div class="prefill-guide-views"><span id="guide-visible-count" role="status">Загружаем схему…</span><div><button class="btn small" data-guide-view="iso">Весь объект</button><button class="btn small" data-guide-view="top">Сверху</button></div></div><div id="prefill-guide-canvas" class="prefill-guide-canvas"><div class="editor-canvas-loading">Открываем 3D-схему…</div></div><div class="prefill-guide-legend"><span class="pending">Нужно загрузить</span><span class="partial">Частично</span><span class="done">Готово</span></div><p class="helper">Нажмите на номер или контейнер. Метки видны сквозь блоки; мышь и касание вращают схему.</p><div id="prefill-guide-error" role="alert"></div></div><aside id="prefill-guide-detail" class="prefill-guide-detail"><p class="helper">Выберите контейнер на схеме или в списке ниже.</p></aside></div><div class="prefill-guide-list-heading"><h4>Контейнеры на схеме</h4><button class="btn small" data-guide-next>Следующий незаполненный</button></div><div id="prefill-guide-list" class="prefill-guide-list"></div></section>`;
}
function guideItemKey(id, raw) {
  const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
  let data = {};
  try { data = typeof raw === 'string' ? JSON.parse(raw) : raw || {}; } catch {}
  return id + ':' + JSON.stringify(sorted(data));
}
function guideTargets() {
  const parsed = new Map((prefillGuide.preview?.containers || []).map(container => [container.key, container]));
  const regions = new Map((prefillGuide.preview?.regions || []).map(region => [region.name, region]));
  const chosen = (state.data.prefill_materials || []).find(item => String(item.id) === prefillGuide.material);
  const chosenKey = chosen ? guideItemKey(chosen.block_id, chosen.item_data) : null;
  const tasks = new Map();
  for (const task of state.data.container_fill || []) {
    if (!tasks.has(task.container_key)) tasks.set(task.container_key, []);
    tasks.get(task.container_key).push(task);
  }
  return (state.data.containers || []).map((container, index) => {
    const detail = parsed.get(container.container_key), region = regions.get(container.region_name);
    const local = [container.x, container.y, container.z];
    const position = detail?.schematic_position || (region && local.every(Number.isFinite) ? local.map((value, axis) => value + region.min[axis]) : null);
    const allTasks = tasks.get(container.container_key) || [];
    const matchedTasks = chosenKey ? allTasks.filter(task => guideItemKey(task.item_id, task.item_data) === chosenKey) : allTasks;
    const required = matchedTasks.reduce((sum, task) => sum + task.required, 0);
    const filled = matchedTasks.reduce((sum, task) => sum + task.filled, 0);
    return {key: container.container_key, number: index + 1, position, region: container.region_name, type: container.block_entity_id,
      name: container.container_name, allTasks, matchedTasks, required, filled,
      remaining: Math.max(0, required - filled), status: filled >= required ? 'done' : filled ? 'partial' : 'pending'};
  }).filter(target => target.required > 0 && target.position?.every(Number.isFinite));
}
function renderPrefillGuideDetail(target) {
  const root = $('#prefill-guide-detail');
  if (!root || root.contains(document.activeElement) && document.activeElement.matches('[data-container-fill]')) return;
  if (!target) {
    root.innerHTML = '<h4>Выберите контейнер</h4><p class="helper">Выберите номер на схеме или измените фильтр предметов.</p>';
    return;
  }
  const type = target.type.split(':').pop();
  const columns = /dispenser|dropper|crafter|furnace|smoker/.test(type) ? 3 : /hopper|brewing_stand/.test(type) ? 5 : 9;
  const baseSlots = /dispenser|dropper|crafter/.test(type) ? 9 : /hopper|brewing_stand/.test(type) ? 5 : /furnace|smoker/.test(type) ? 3 : 27;
  const furnace = /furnace|smoker/.test(type);
  const brewing = type === 'brewing_stand';
  const cellStyle = slot => {
    const placement = furnace ? [[1, 1], [1, 3], [3, 2]][slot] : brewing ? [[2, 3], [3, 3], [4, 3], [3, 1], [1, 1]][slot] : null;
    return placement ? `style="grid-column:${placement[0]};grid-row:${placement[1]}"` : '';
  };
  const purpose = slot => furnace ? ['Сырьё', 'Топливо', 'Результат'][slot] : brewing ? ['Бутылочка', 'Бутылочка', 'Бутылочка', 'Ингредиент', 'Топливо'][slot] : '';
  const slotCount = Math.min(256, Math.max(baseSlots, ...target.allTasks.map(task => task.slot + 1)));
  const slots = Array.from({length: slotCount}, (_, slot) => {
    const task = target.allTasks.find(item => item.slot === slot);
    if (!task) return `<span class="guide-inventory-slot empty" ${cellStyle(slot)} title="${purpose(slot) || 'Ячейка ' + (slot + 1)}: пусто" aria-label="Ячейка ${slot + 1}: пусто"></span>`;
    const done = task.filled >= task.required;
    const label = `Ячейка ${slot + 1}: ${task.item_label}, нужно ${task.required}, осталось ${Math.max(0, task.required - task.filled)}`;
    return `<button class="guide-inventory-slot ${done ? 'complete' : ''}" ${cellStyle(slot)} data-guide-slot="${task.id}" title="${esc(purpose(slot) ? purpose(slot) + ' · ' + label : label)}" aria-label="${esc(label)}"><img src="${icon(task.item_id)}" alt=""><small>${fmt(task.required)}</small>${done ? '<i>✓</i>' : ''}</button>`;
  }).join('');
  const inventory = `<div class="guide-inventory ${columns === 3 ? 'compact' : ''}" style="--guide-cols:${columns}" role="group" aria-label="Ячейки контейнера">${slots}</div><p class="helper">Нажмите на предмет, чтобы перейти к его ячейке.</p>`;
  const rows = target.allTasks.map(task => {
    const matched = target.matchedTasks.some(row => row.id === task.id);
    let itemData = {};
    try { itemData = JSON.parse(task.item_data || '{}'); } catch {}
    const extra = Object.keys(itemData || {}).length ? `<details class="container-item-nbt"><summary>Данные предмета</summary><pre>${esc(JSON.stringify(itemData, null, 2))}</pre></details>` : '';
    return `<article data-guide-task="${task.id}" class="guide-slot ${task.filled >= task.required ? 'complete' : ''} ${prefillGuide.material && !matched ? 'other-item' : ''}"><div class="guide-slot-item"><img src="${icon(task.item_id)}" width="32" height="32" alt=""><div><small>Ячейка ${task.slot + 1}${purpose(task.slot) ? ' · ' + purpose(task.slot) : ''}</small><b>${esc(task.item_label)}</b><span>Нужно ${fmt(task.required)} · осталось ${fmt(Math.max(0, task.required - task.filled))}</span></div></div>${extra}<label>Уже загрузили<input type="number" min="0" max="${task.required}" step="1" value="${task.filled}" data-container-fill="${task.id}" aria-label="Загружено в ячейку ${task.slot + 1}: ${esc(task.item_label)}" ${state.data.project.is_closed ? 'disabled' : ''}></label>${task.filled < task.required ? `<button class="btn small" data-guide-slot-fill="${task.id}" ${state.data.project.is_closed ? 'disabled' : ''}>Ячейка заполнена</button>` : '<span class="guide-slot-done">✓ Готово</span>'}</article>`;
  }).join('');
  root.innerHTML = `<header><h4>№${target.number} · ${esc(target.name)}</h4><p><b>XYZ в схеме: ${target.position.join(', ')}</b><br>Регион: ${esc(target.region)}</p><button class="btn small" data-guide-focus>Приблизить контейнер</button></header>${inventory}<div class="guide-slot-list">${rows}</div>`;
}
function refreshPrefillGuide() {
  if (!prefillGuide.node?.isConnected || !prefillGuide.preview) return;
  const targets = guideTargets();
  if (!targets.some(target => target.key === prefillGuide.selected)) prefillGuide.selected = '';
  let visible = targets.filter(target => !prefillGuide.remainingOnly || target.remaining > 0 || target.key === prefillGuide.selected);
  if (!prefillGuide.selected && visible.length) prefillGuide.selected = visible[0].key;
  prefillGuide.targets = targets;
  const materialFilter = $('#guide-material');
  if (materialFilter) materialFilter.value = prefillGuide.material;
  prefillGuide.scene?.containers(visible);
  prefillGuide.scene?.selectContainer(prefillGuide.selected);
  const list = $('#prefill-guide-list');
  if (list) list.innerHTML = visible.map(target => `<button class="guide-container-choice ${target.status}" data-guide-container="${esc(target.key)}" aria-pressed="${target.key === prefillGuide.selected}"><b>№${target.number} · ${esc(target.name)}</b><small>${target.position.join(', ')} · ${esc(target.region)}</small><span>${target.remaining ? 'Загрузить ещё ' + fmt(target.remaining) : '✓ Заполнен'}</span></button>`).join('') || '<p class="helper">Незавершённых контейнеров с выбранными предметами нет. Снимите фильтр «Только незаполненные», чтобы показать готовые.</p>';
  const count = $('#guide-visible-count');
  if (count) count.textContent = `Показано контейнеров: ${fmt(visible.length)} / ${fmt(targets.length)}`;
  renderPrefillGuideDetail(targets.find(target => target.key === prefillGuide.selected));
}
function selectPrefillGuideContainer(key, focus = false) {
  prefillGuide.selected = key;
  refreshPrefillGuide();
  prefillGuide.scene?.selectContainer(key, focus);
}
async function mountPrefillGuide() {
  const node = $('#prefill-guide'), canvas = $('#prefill-guide-canvas');
  if (!node || !canvas) return;
  const key = prefillGuideKey();
  if (prefillGuide.node === node && prefillGuide.scene) return refreshPrefillGuide();
  disposePrefillGuide();
  const generation = ++prefillGuide.generation;
  if (prefillGuide.cacheKey !== key) {
    prefillGuide.cacheKey = key; prefillGuide.preview = null; prefillGuide.loading = null;
    prefillGuide.pose = null; prefillGuide.selected = '';
  }
  prefillGuide.node = node;
  $('#prefill-guide-error').textContent = '';
  try {
    if (!prefillGuide.preview) {
      if (!prefillGuide.loading) {
        const projectId = state.id, accessKey = state.key, filename = state.data.project.filename;
        prefillGuide.loading = (async () => {
          const response = await fetch('./api/schematic-source?project=' + encodeURIComponent(projectId), {headers: {'X-Collection-Key': accessKey}, cache: 'no-store'});
          if (!response.ok) throw new Error('Не удалось получить сохранённую схему');
          const file = new File([await response.blob()], filename || 'schematic.litematic', {type: 'application/octet-stream'});
          return editorRequest('preview', file, {});
        })();
      }
      const preview = await prefillGuide.loading;
      if (prefillGuide.cacheKey !== key) return;
      prefillGuide.preview = preview;
    }
    if (generation !== prefillGuide.generation || !node.isConnected) return;
    refreshPrefillGuide();
    const {mountSchematic} = await import('./schematic3d.js?v=11');
    if (generation !== prefillGuide.generation || !node.isConnected) return;
    canvas.innerHTML = '';
    const scene = await mountSchematic(canvas, prefillGuide.preview, {
      pose: prefillGuide.pose, ghost: prefillGuide.ghost,
      onContainerPick(key) { selectPrefillGuideContainer(key); },
    });
    if (generation !== prefillGuide.generation || !node.isConnected) { scene.dispose(); return; }
    prefillGuide.scene = scene;
    refreshPrefillGuide();
  } catch (error) {
    if (generation !== prefillGuide.generation || !node.isConnected) return;
    prefillGuide.loading = null;
    canvas.innerHTML = '<div class="empty compact"><h4>3D-схема не загрузилась</h4><p>Можно продолжить раскладку через список контейнеров.</p><button class="btn small" data-guide-retry>Повторить</button></div>';
    $('#prefill-guide-error').textContent = error.message;
  }
}
document.addEventListener('change', event => {
  if (event.target.id === 'guide-material') { prefillGuide.material = event.target.value; prefillGuide.selected = ''; refreshPrefillGuide(); }
  if (event.target.id === 'guide-remaining') { prefillGuide.remainingOnly = event.target.checked; refreshPrefillGuide(); }
  if (event.target.id === 'guide-ghost') { prefillGuide.ghost = event.target.checked; prefillGuide.scene?.ghost(prefillGuide.ghost); }
});
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.prefillView) { state.prefillView = button.dataset.prefillView; renderContainers(); }
  if (button.hasAttribute('data-guide-scroll') || button.dataset.guideMaterialId) {
    if (button.dataset.guideMaterialId) { prefillGuide.material = button.dataset.guideMaterialId; prefillGuide.selected = ''; }
    state.prefillView = '3d'; renderContainers();
    $('#prefill-guide')?.scrollIntoView({block: 'start', behavior: 'smooth'});
  }
  if (button.dataset.guideContainer) selectPrefillGuideContainer(button.dataset.guideContainer, true);
  if (button.hasAttribute('data-guide-focus')) prefillGuide.scene?.selectContainer(prefillGuide.selected, true);
  if (button.dataset.guideView) prefillGuide.scene?.view(button.dataset.guideView);
  if (button.hasAttribute('data-guide-next')) {
    const candidates = prefillGuide.targets.filter(target => target.remaining > 0);
    const current = candidates.findIndex(target => target.key === prefillGuide.selected);
    if (candidates.length) selectPrefillGuideContainer(candidates[(current + 1) % candidates.length].key, true);
    else toast('Все выбранные контейнеры заполнены');
  }
  if (button.dataset.guideSlotFill) {
    const input = $('#prefill-guide-detail [data-container-fill="' + Number(button.dataset.guideSlotFill) + '"]');
    if (input) { input.value = input.max; saveContainerFill(input); }
  }
  if (button.dataset.guideSlot) {
    const row = $('#prefill-guide-detail [data-guide-task="' + Number(button.dataset.guideSlot) + '"]');
    row?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    row?.querySelector('input')?.focus({preventScroll: true});
  }
  if (button.hasAttribute('data-guide-retry')) mountPrefillGuide();
  if (button.hasAttribute('data-open-prefill-guide')) {
    state.prefillView = '3d';
    setProjectMode('collection');
    navigateSection('containers');
  }
});
