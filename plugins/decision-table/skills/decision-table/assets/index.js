const decisionTable = window.decisionTable;
const tableId = window.decisionTableId;
const tableStoragePrefix = 'decision-table:';
const tableStorageKey = `${tableStoragePrefix}${tableId}`;
const tableStorageMaxAgeMs = 30 * 24 * 60 * 60 * 1000;
const preferenceStorageKey = 'decision-table-preferences';
const advanceDelayMs = 600;
const advanceLockMs = 400;
const decisionValues = ['yes', 'no', 'pending'];
const decisionButtonLabels = { yes: 'Yes', no: 'No', unclear: 'Unclear' };
const toneValues = ['high', 'medium', 'low'];
const decisionIconPaths = {
  yes: 'M20 6 9 17l-5-5',
  no: 'M18 6 6 18M6 6l12 12',
  unclear: 'M8 8.5a4 4 0 1 1 6 3.4c-1.3.8-2 1.6-2 3.1M12 19.5h.01',
};
const svgNamespace = 'http://www.w3.org/2000/svg';

const titleElement = document.getElementById('table-title');
const descriptionElement = document.getElementById('table-description');
const summaryElement = document.getElementById('decision-summary');
const saveStatusElement = document.getElementById('save-status');
const saveButtonElement = document.getElementById('save-button');
const viewButtonElement = document.getElementById('view-button');
const themeButtonElement = document.getElementById('theme-button');
const stripElement = document.getElementById('decision-strip');
const mainElement = document.getElementById('sheet-main');
const cardElement = document.getElementById('decision-card');
const tableWrapperElement = document.getElementById('table-wrapper');
const columnRowElement = document.getElementById('column-row');
const rowListElement = document.getElementById('row-list');
const tableErrorElement = document.getElementById('table-error');
const tableNoteSectionElement = document.getElementById('table-note-section');
const tableNoteElement = document.getElementById('table-note');
const copyFallbackElement = document.getElementById('copy-fallback');
const copyFallbackTextElement = document.getElementById('copy-fallback-text');

const tableRows = Array.isArray(decisionTable?.rows) ? decisionTable.rows : [];
const rowIds = tableRows.map((tableRow) => String(tableRow?.id ?? ''));
const rowStates = new Map();
const touchedRowIds = new Set();
const sheetPreferences = { theme: 'dark', view: 'card' };
let tableColumns = [];
let tableNote = '';
let tableUpdatedAt = 0;
let tableSavedAt = 0;
let currentRowIndex = 0;
let advanceTimer = 0;
let decisionClick = { rowId: '', decision: '', time: 0 };

function readStorage(storageKey) {
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

function writeStorage(storageKey, storageContent) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(storageContent));
  } catch {
    return;
  }
}

function writeStoredTable() {
  writeStorage(tableStorageKey, {
    visitedAt: Date.now(),
    updatedAt: tableUpdatedAt,
    savedAt: tableSavedAt,
    currentRowId: rowIds[currentRowIndex],
    tableNote,
    rowStates: Object.fromEntries([...touchedRowIds].map((rowId) => [rowId, rowStates.get(rowId)])),
  });
}

function pruneStoredTables() {
  try {
    const cutoffTime = Date.now() - tableStorageMaxAgeMs;
    for (const storedTableKey of Object.keys(localStorage)) {
      if (!storedTableKey.startsWith(tableStoragePrefix)) continue;
      const storedTable = readStorage(storedTableKey);
      const storedTableTime = Math.max(storedTable?.visitedAt ?? 0, storedTable?.updatedAt ?? 0, storedTable?.savedAt ?? 0);
      if (storedTableTime < cutoffTime) localStorage.removeItem(storedTableKey);
    }
  } catch {
    return;
  }
}

function loadPreferences() {
  const storedPreferences = readStorage(preferenceStorageKey);
  if (['dark', 'light'].includes(storedPreferences?.theme)) sheetPreferences.theme = storedPreferences.theme;
  if (['card', 'table'].includes(storedPreferences?.view)) sheetPreferences.view = storedPreferences.view;
}

function applyTheme() {
  document.documentElement.dataset.theme = sheetPreferences.theme;
  themeButtonElement.textContent = sheetPreferences.theme === 'dark' ? 'Light theme' : 'Dark theme';
}

function isFilledId(idValue) {
  return (typeof idValue === 'string' || typeof idValue === 'number') && String(idValue).trim() !== '';
}

function findTableError() {
  if (!decisionTable || typeof decisionTable !== 'object') return 'table.json is missing or is not valid JSON.';
  if (!tableRows.length) return 'table.json has no rows.';
  if (decisionTable.columns !== undefined) {
    if (!Array.isArray(decisionTable.columns)) return 'columns must be a list.';
    const invalidColumnIndex = decisionTable.columns.findIndex((tableColumn) => typeof tableColumn !== 'string'
      && !(tableColumn && typeof tableColumn === 'object' && isFilledId(tableColumn.id)));
    if (invalidColumnIndex >= 0) return `Column ${invalidColumnIndex + 1} needs an id.`;
  }
  const invalidRowIndex = tableRows.findIndex((tableRow) => !tableRow || typeof tableRow !== 'object' || !isFilledId(tableRow.id));
  if (invalidRowIndex >= 0) return `Row ${invalidRowIndex + 1} needs an id.`;
  if (new Set(rowIds).size !== rowIds.length) return 'Every row needs a unique id.';
  return '';
}

function readColumns() {
  if (Array.isArray(decisionTable.columns)) {
    return decisionTable.columns.map((tableColumn) => (typeof tableColumn === 'string'
      ? { id: tableColumn, label: tableColumn, tones: null }
      : {
        id: String(tableColumn.id),
        label: String(tableColumn.label ?? tableColumn.id),
        tones: tableColumn.tones && typeof tableColumn.tones === 'object' ? tableColumn.tones : null,
      }));
  }
  const columnIds = [...new Set(tableRows.flatMap((tableRow) => Object.keys(tableRow.cells ?? {})))];
  return columnIds.map((columnId) => ({ id: columnId, label: columnId, tones: null }));
}

function applyStoredTable(storedTable) {
  rowStates.clear();
  touchedRowIds.clear();
  for (const rowId of rowIds) {
    rowStates.set(rowId, { decision: 'pending', note: '', isUnclear: false });
  }
  for (const [rowId, storedRowState] of Object.entries(storedTable?.rowStates ?? {})) {
    if (!rowStates.has(rowId) || !decisionValues.includes(storedRowState?.decision)) continue;
    rowStates.set(rowId, {
      decision: storedRowState.decision,
      note: String(storedRowState.note ?? ''),
      isUnclear: storedRowState.isUnclear === true && storedRowState.decision === 'pending',
    });
    touchedRowIds.add(rowId);
  }
  tableNote = String(storedTable?.tableNote ?? '');
  tableNoteElement.value = tableNote;
  tableUpdatedAt = storedTable?.updatedAt ?? 0;
  tableSavedAt = storedTable?.savedAt ?? 0;
}

function loadRowStates() {
  const storedTable = readStorage(tableStorageKey);
  applyStoredTable(storedTable);
  const storedRowIndex = rowIds.indexOf(storedTable?.currentRowId);
  const firstOpenIndex = rowIds.findIndex((rowId) => readRowState(rowId) === 'pending');
  currentRowIndex = storedRowIndex >= 0 ? storedRowIndex : Math.max(firstOpenIndex, 0);
}

function readRowState(rowId) {
  const rowState = rowStates.get(rowId);
  return rowState.isUnclear ? 'unclear' : rowState.decision;
}

function formatCellText(cellValue) {
  return cellValue !== null && typeof cellValue === 'object' ? JSON.stringify(cellValue) : String(cellValue ?? '');
}

function renderCellText(cellTextElement, cellValue) {
  const cellText = formatCellText(cellValue);
  const codeParts = cellText.split('`');
  const cellParts = codeParts.length % 2 === 1 ? codeParts : [cellText];
  const boldMarkCount = cellParts.reduce((markCount, cellPart, cellPartIndex) => (
    cellPartIndex % 2 === 0 ? markCount + cellPart.split('**').length - 1 : markCount
  ), 0);
  const isBoldBalanced = boldMarkCount % 2 === 0;
  let textParentElement = cellTextElement;
  cellParts.forEach((cellPart, cellPartIndex) => {
    if (cellPartIndex % 2 === 1) {
      const codeElement = document.createElement('code');
      codeElement.textContent = cellPart;
      textParentElement.append(codeElement);
      return;
    }
    const boldParts = isBoldBalanced ? cellPart.split('**') : [cellPart];
    boldParts.forEach((boldPart, boldPartIndex) => {
      if (boldPartIndex > 0) {
        if (textParentElement === cellTextElement) {
          textParentElement = document.createElement('strong');
          cellTextElement.append(textParentElement);
        } else {
          textParentElement = cellTextElement;
        }
      }
      if (boldPart) textParentElement.append(boldPart);
    });
  });
}

function findCellTone(tableColumn, cellValue) {
  const cellTone = tableColumn.tones?.[formatCellText(cellValue)];
  return toneValues.includes(cellTone) ? cellTone : null;
}

function createToneBadge(cellValue, cellTone) {
  const toneBadgeElement = document.createElement('span');
  toneBadgeElement.className = 'tone-badge';
  toneBadgeElement.dataset.tone = cellTone;
  toneBadgeElement.textContent = formatCellText(cellValue);
  return toneBadgeElement;
}

function createCellText(cellValue, tableColumn) {
  const cellTextElement = document.createElement('div');
  cellTextElement.className = 'cell-text';
  const cellTone = findCellTone(tableColumn, cellValue);
  if (cellTone) {
    cellTextElement.append(createToneBadge(cellValue, cellTone));
  } else {
    renderCellText(cellTextElement, cellValue);
  }
  return cellTextElement;
}

function createDecisionIcon(decision) {
  const decisionIconElement = document.createElementNS(svgNamespace, 'svg');
  decisionIconElement.setAttribute('class', 'decision-icon');
  decisionIconElement.setAttribute('viewBox', '0 0 24 24');
  const iconPathElement = document.createElementNS(svgNamespace, 'path');
  iconPathElement.setAttribute('d', decisionIconPaths[decision]);
  decisionIconElement.append(iconPathElement);
  return decisionIconElement;
}

function createDecisionGroup() {
  const decisionGroupElement = document.createElement('div');
  decisionGroupElement.className = 'decision-group';
  for (const [decision, decisionButtonLabel] of Object.entries(decisionButtonLabels)) {
    const decisionButtonElement = document.createElement('button');
    decisionButtonElement.type = 'button';
    decisionButtonElement.className = 'decision-button';
    decisionButtonElement.dataset.decision = decision;
    decisionButtonElement.append(createDecisionIcon(decision), decisionButtonLabel);
    decisionGroupElement.append(decisionButtonElement);
  }
  return decisionGroupElement;
}

function createNoteField(rowId) {
  const noteFieldElement = document.createElement('textarea');
  noteFieldElement.className = 'note-field';
  noteFieldElement.rows = 2;
  noteFieldElement.value = rowStates.get(rowId).note;
  return noteFieldElement;
}

function createStepButton(stepLabel, rowStep) {
  const stepButtonElement = document.createElement('button');
  stepButtonElement.type = 'button';
  stepButtonElement.className = 'tool-button';
  stepButtonElement.dataset.rowStep = String(rowStep);
  stepButtonElement.textContent = stepLabel;
  const targetRowIndex = currentRowIndex + rowStep;
  stepButtonElement.disabled = targetRowIndex < 0 || targetRowIndex >= rowIds.length;
  return stepButtonElement;
}

function renderRowDecision(rowId) {
  for (const rowElement of document.querySelectorAll(`[data-row-id="${CSS.escape(rowId)}"]`)) {
    rowElement.dataset.decision = readRowState(rowId);
  }
  updateStrip();
}

function renderCard() {
  const tableRow = tableRows[currentRowIndex];
  const rowId = rowIds[currentRowIndex];
  cardElement.replaceChildren();
  cardElement.dataset.rowId = rowId;
  cardElement.dataset.decision = readRowState(rowId);

  const cardHeadingElement = document.createElement('h2');
  cardHeadingElement.className = 'card-heading';
  const rowIdElement = document.createElement('span');
  rowIdElement.className = 'row-id';
  rowIdElement.textContent = rowId;
  const cardPositionElement = document.createElement('span');
  cardPositionElement.className = 'card-position';
  cardPositionElement.append(`Row ${currentRowIndex + 1} of ${rowIds.length}`, createStepButton('Previous', -1));
  cardHeadingElement.append(rowIdElement);

  const cardFieldsElement = document.createElement('dl');
  cardFieldsElement.className = 'card-fields';
  for (const tableColumn of tableColumns) {
    const cellValue = tableRow.cells?.[tableColumn.id];
    if (!formatCellText(cellValue).trim()) continue;
    const cellTone = findCellTone(tableColumn, cellValue);
    if (cellTone) {
      const toneBadgeElement = createToneBadge(cellValue, cellTone);
      toneBadgeElement.title = tableColumn.label;
      cardHeadingElement.append(toneBadgeElement);
      continue;
    }
    const cardFieldElement = document.createElement('div');
    cardFieldElement.className = 'card-field';
    const fieldLabelElement = document.createElement('dt');
    fieldLabelElement.textContent = tableColumn.label;
    const fieldValueElement = document.createElement('dd');
    fieldValueElement.append(createCellText(cellValue, tableColumn));
    cardFieldElement.append(fieldLabelElement, fieldValueElement);
    cardFieldsElement.append(cardFieldElement);
  }
  cardHeadingElement.append(cardPositionElement);

  const cardDecisionElement = document.createElement('div');
  cardDecisionElement.className = 'card-decision';
  const noteLabelElement = document.createElement('label');
  noteLabelElement.className = 'note-label';
  noteLabelElement.htmlFor = 'note-field';
  noteLabelElement.textContent = 'Note on this row (optional)';
  const noteFieldElement = createNoteField(rowId);
  noteFieldElement.id = 'note-field';
  const cardActionsElement = createDecisionGroup();
  cardActionsElement.append(createStepButton('Next', 1));
  cardDecisionElement.append(noteLabelElement, noteFieldElement, cardActionsElement);

  cardElement.append(cardHeadingElement, cardFieldsElement, cardDecisionElement);
}

function renderColumns() {
  const columnLabels = ['#', ...tableColumns.map((tableColumn) => tableColumn.label), 'Decision', 'Note'];
  for (const columnLabel of columnLabels) {
    const columnElement = document.createElement('th');
    columnElement.textContent = columnLabel;
    columnRowElement.append(columnElement);
  }
}

function createTableRow(tableRow, rowIndex) {
  const rowId = rowIds[rowIndex];
  const rowElement = document.createElement('tr');
  rowElement.dataset.rowId = rowId;
  rowElement.dataset.decision = readRowState(rowId);

  const rowHeaderElement = document.createElement('th');
  const rowIdButtonElement = document.createElement('button');
  rowIdButtonElement.type = 'button';
  rowIdButtonElement.className = 'row-id-button';
  rowIdButtonElement.dataset.rowIndex = String(rowIndex);
  rowIdButtonElement.textContent = rowId;
  rowHeaderElement.append(rowIdButtonElement);
  rowElement.append(rowHeaderElement);

  for (const tableColumn of tableColumns) {
    const cellElement = document.createElement('td');
    cellElement.dataset.label = tableColumn.label;
    cellElement.append(createCellText(tableRow.cells?.[tableColumn.id], tableColumn));
    rowElement.append(cellElement);
  }

  const decisionCellElement = document.createElement('td');
  decisionCellElement.dataset.label = 'Decision';
  decisionCellElement.append(createDecisionGroup());
  const noteCellElement = document.createElement('td');
  noteCellElement.dataset.label = 'Note';
  noteCellElement.append(createNoteField(rowId));
  rowElement.append(decisionCellElement, noteCellElement);
  return rowElement;
}

function renderTable() {
  rowListElement.replaceChildren(...tableRows.map(createTableRow));
}

function renderStrip() {
  stripElement.replaceChildren(...rowIds.map((rowId, rowIndex) => {
    const stripSegmentElement = document.createElement('button');
    stripSegmentElement.type = 'button';
    stripSegmentElement.className = 'strip-segment';
    stripSegmentElement.dataset.rowIndex = String(rowIndex);
    return stripSegmentElement;
  }));
}

function updateStrip() {
  const isCardView = sheetPreferences.view === 'card';
  [...stripElement.children].forEach((stripSegmentElement, rowIndex) => {
    const rowId = rowIds[rowIndex];
    const rowStateName = readRowState(rowId);
    stripSegmentElement.dataset.decision = rowStateName;
    stripSegmentElement.dataset.isCurrent = String(isCardView && rowIndex === currentRowIndex);
    stripSegmentElement.title = `${rowId}: ${rowStateName}`;
  });
}

function renderView() {
  if (sheetPreferences.view === 'card') {
    renderCard();
  } else {
    renderTable();
  }
  updateStrip();
}

function countDecisions() {
  const decisionCounts = { yes: 0, no: 0, unclear: 0, pending: 0 };
  for (const rowId of rowIds) decisionCounts[readRowState(rowId)] += 1;
  return decisionCounts;
}

function createSummaryCount(decision, decisionCount) {
  const summaryCountElement = document.createElement('span');
  summaryCountElement.className = 'summary-count';
  summaryCountElement.dataset.decision = decision;
  summaryCountElement.append(createDecisionIcon(decision), `${decisionCount} ${decision}`);
  return summaryCountElement;
}

function formatSaveTime(saveTime) {
  return new Date(saveTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function setSaveStatus(saveState, saveStatusText) {
  saveStatusElement.dataset.saveState = saveState;
  saveButtonElement.dataset.saveState = saveState;
  saveStatusElement.textContent = saveStatusText;
}

function renderSummary() {
  const decisionCounts = countDecisions();
  const decidedCountElement = document.createElement('strong');
  decidedCountElement.textContent = `${decisionCounts.yes + decisionCounts.no} / ${rowIds.length}`;
  summaryElement.replaceChildren(
    decidedCountElement,
    ' decided',
    createSummaryCount('yes', decisionCounts.yes),
    createSummaryCount('no', decisionCounts.no),
  );
  if (decisionCounts.unclear) summaryElement.append(createSummaryCount('unclear', decisionCounts.unclear));
  const pendingText = decisionCounts.pending ? `, ${decisionCounts.pending} still pending` : '';
  if (!tableSavedAt) {
    setSaveStatus('new', decisionCounts.pending ? 'Not saved yet' : 'All rows decided. Save when ready.');
  } else if (tableUpdatedAt > tableSavedAt) {
    setSaveStatus('unsaved', 'Unsaved changes');
  } else {
    setSaveStatus('saved', `Saved at ${formatSaveTime(tableSavedAt)}${pendingText}`);
  }
}

function recordChange(rowId) {
  if (rowId) touchedRowIds.add(rowId);
  tableUpdatedAt = Date.now();
  writeStoredTable();
  renderSummary();
}

function setRowDecision(rowId, buttonDecision) {
  const rowState = rowStates.get(rowId);
  if (buttonDecision === 'unclear') {
    rowState.isUnclear = !rowState.isUnclear;
    rowState.decision = 'pending';
  } else {
    rowState.decision = rowState.decision === buttonDecision ? 'pending' : buttonDecision;
    rowState.isUnclear = false;
  }
  renderRowDecision(rowId);
  recordChange(rowId);
  return readRowState(rowId);
}

function findNextPendingIndex() {
  for (let rowOffset = 1; rowOffset <= rowIds.length; rowOffset += 1) {
    const rowIndex = (currentRowIndex + rowOffset) % rowIds.length;
    if (readRowState(rowIds[rowIndex]) === 'pending') return rowIndex;
  }
  return -1;
}

function showRow(rowIndex) {
  clearTimeout(advanceTimer);
  currentRowIndex = rowIndex;
  writeStoredTable();
  if (sheetPreferences.view !== 'card') {
    setView('card');
  } else {
    renderView();
  }
  mainElement.scrollTo({ top: 0 });
}

function moveRow(rowStep) {
  const targetRowIndex = currentRowIndex + rowStep;
  if (targetRowIndex >= 0 && targetRowIndex < rowIds.length) showRow(targetRowIndex);
}

function isRepeatClick(rowId, buttonDecision) {
  return decisionClick.rowId === rowId
    && decisionClick.decision === buttonDecision
    && performance.now() - decisionClick.time < advanceDelayMs;
}

function lockCardDecisions() {
  const decisionButtonElements = cardElement.querySelectorAll('.decision-button');
  for (const decisionButtonElement of decisionButtonElements) decisionButtonElement.disabled = true;
  setTimeout(() => {
    for (const decisionButtonElement of decisionButtonElements) decisionButtonElement.disabled = false;
  }, advanceLockMs);
}

function decideCurrentRow(buttonDecision) {
  clearTimeout(advanceTimer);
  const rowDecision = setRowDecision(rowIds[currentRowIndex], buttonDecision);
  if (rowDecision === 'pending') return;
  advanceTimer = setTimeout(() => {
    const nextPendingIndex = findNextPendingIndex();
    if (nextPendingIndex < 0) return;
    showRow(nextPendingIndex);
    lockCardDecisions();
  }, advanceDelayMs);
}

function setView(viewName) {
  clearTimeout(advanceTimer);
  sheetPreferences.view = viewName;
  writeStorage(preferenceStorageKey, sheetPreferences);
  const isCardView = viewName === 'card';
  cardElement.hidden = !isCardView;
  tableWrapperElement.hidden = isCardView;
  viewButtonElement.textContent = isCardView ? 'All rows' : 'One at a time';
  renderView();
}

function copyTextLegacy(copyContent) {
  const copyFieldElement = Object.assign(document.createElement('textarea'), { value: copyContent, readOnly: true });
  copyFieldElement.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(copyFieldElement);
  copyFieldElement.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    copyFieldElement.remove();
  }
}

async function copyText(copyContent) {
  if (!navigator.clipboard) return copyTextLegacy(copyContent);
  try {
    await navigator.clipboard.writeText(copyContent);
    return true;
  } catch {
    return copyTextLegacy(copyContent);
  }
}

async function saveDecisions() {
  const saveTime = Date.now();
  const decisionSave = {
    tableId,
    savedAt: new Date(saveTime).toISOString(),
    decisionCounts: countDecisions(),
    tableNote: tableNote.trim(),
    rows: rowIds.map((rowId) => {
      const rowState = rowStates.get(rowId);
      return { id: rowId, decision: rowState.decision, isUnclear: rowState.isUnclear, note: rowState.note.trim() };
    }),
  };
  const decisionSaveText = JSON.stringify(decisionSave, null, 2);
  if (await copyText(decisionSaveText)) {
    tableSavedAt = saveTime;
    writeStoredTable();
    renderSummary();
    window.close();
    return;
  }
  setSaveStatus('failed', 'Copy failed. Copy the text by hand.');
  copyFallbackTextElement.value = decisionSaveText;
  if (!copyFallbackElement.open) copyFallbackElement.showModal();
  copyFallbackTextElement.select();
}

function showTableError(tableErrorText) {
  tableErrorElement.textContent = tableErrorText;
  tableErrorElement.hidden = false;
  cardElement.hidden = true;
  tableWrapperElement.hidden = true;
  tableNoteSectionElement.hidden = true;
  saveButtonElement.disabled = true;
  viewButtonElement.disabled = true;
}

function renderSheet() {
  if (decisionTable.language) document.documentElement.lang = decisionTable.language;
  if (decisionTable.title) {
    document.title = decisionTable.title;
    titleElement.textContent = decisionTable.title;
  }
  if (decisionTable.description) {
    descriptionElement.textContent = decisionTable.description;
    descriptionElement.hidden = false;
  }
  pruneStoredTables();
  loadRowStates();
  tableColumns = readColumns();
  renderColumns();
  renderStrip();
  setView(sheetPreferences.view);
  renderSummary();
  tableNoteSectionElement.hidden = false;
}

function startTable() {
  loadPreferences();
  applyTheme();
  themeButtonElement.addEventListener('click', () => {
    sheetPreferences.theme = sheetPreferences.theme === 'dark' ? 'light' : 'dark';
    writeStorage(preferenceStorageKey, sheetPreferences);
    applyTheme();
  });

  const tableErrorText = findTableError();
  if (tableErrorText) {
    showTableError(tableErrorText);
    return;
  }
  try {
    renderSheet();
  } catch (renderError) {
    showTableError(`table.json could not be shown: ${renderError.message}`);
    return;
  }

  mainElement.addEventListener('click', (event) => {
    const decisionButtonElement = event.target.closest('.decision-button:enabled');
    if (decisionButtonElement) {
      const buttonDecision = decisionButtonElement.dataset.decision;
      const { rowId } = decisionButtonElement.closest('[data-row-id]').dataset;
      if (isRepeatClick(rowId, buttonDecision)) return;
      decisionClick = { rowId, decision: buttonDecision, time: performance.now() };
      if (sheetPreferences.view === 'card') {
        decideCurrentRow(buttonDecision);
      } else {
        setRowDecision(rowId, buttonDecision);
      }
      return;
    }
    const stepButtonElement = event.target.closest('[data-row-step]');
    if (stepButtonElement) {
      moveRow(Number(stepButtonElement.dataset.rowStep));
      return;
    }
    const rowIdButtonElement = event.target.closest('.row-id-button');
    if (rowIdButtonElement) showRow(Number(rowIdButtonElement.dataset.rowIndex));
  });

  mainElement.addEventListener('focusin', (event) => {
    if (event.target.matches('.note-field')) clearTimeout(advanceTimer);
  });

  mainElement.addEventListener('input', (event) => {
    if (event.target === tableNoteElement) {
      tableNote = tableNoteElement.value;
      recordChange();
      return;
    }
    if (!event.target.matches('.note-field')) return;
    const rowId = event.target.closest('[data-row-id]').dataset.rowId;
    rowStates.get(rowId).note = event.target.value;
    recordChange(rowId);
  });

  stripElement.addEventListener('click', (event) => {
    const stripSegmentElement = event.target.closest('.strip-segment');
    if (stripSegmentElement) showRow(Number(stripSegmentElement.dataset.rowIndex));
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== tableStorageKey) return;
    applyStoredTable(readStorage(tableStorageKey));
    renderView();
    renderSummary();
  });

  viewButtonElement.addEventListener('click', () => setView(sheetPreferences.view === 'card' ? 'table' : 'card'));
  saveButtonElement.addEventListener('click', saveDecisions);
}

startTable();
