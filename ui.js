let files = {
    "_template.md": DEFAULT_TEMPLATE
};

let currentFile = null;
let cachedAtoms = {};
let acMatches = [];
let acSelectedIndex = 0;

function setStatus(text) {
    document.getElementById('save-status').innerText = text;
}

function setMobileTab(tabName) {
    const main = document.getElementById('main-layout');
    main.dataset.activeTab = tabName;

    document.querySelectorAll('.mobile-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
}

function runLinter() {
    const level = parseInt(document.getElementById('strictness-level').value, 10);
    const { atoms, issues, rulesCount } = validateWorldview(files, level);
    cachedAtoms = atoms;
    updatePrefixSyncButton();
    renderSidebar(atoms);
    renderIssues(issues, rulesCount);
}

function updatePrefixSyncButton() {
    const btn = document.getElementById('btn-sync-prefix');
    if (!currentFile || currentFile === '_template.md' || !files[currentFile]) {
        btn.classList.add('hidden');
        return;
    }

    const atom = parseAtom(currentFile, files[currentFile]);
    const currentId = atom.meta.id;
    const currentType = atom.meta.type;
    const expectedPrefix = TYPE_PREFIXES[currentType];

    const autoPrefixMatch = currentId.match(/^(ax|rl|fc|hy|dp|in)-(\d+)$/);
    if (autoPrefixMatch && expectedPrefix && autoPrefixMatch[1] !== expectedPrefix) {
        const suggestedId = generateNextId(files, currentType);
        btn.innerText = '🔄 ' + currentId + ' → ' + suggestedId;
        btn.dataset.suggestedId = suggestedId;
        btn.classList.remove('hidden');
    } else {
        btn.classList.add('hidden');
    }
}

function renderSidebar(atoms) {
    const list = document.getElementById('node-list');
    const searchVal = (document.getElementById('node-search').value || '').toLowerCase().trim();
    list.innerHTML = '';

    const allKeys = Object.keys(atoms).sort((a, b) => (a === '_template' ? -1 : b === '_template' ? 1 : a.localeCompare(b)));
    const count = allKeys.filter(k => k !== '_template').length;
    document.getElementById('node-count').innerText = count;
    document.getElementById('mob-node-count').innerText = count;

    const filteredKeys = allKeys.filter(id => {
        if (!searchVal) return true;
        if (id === '_template') return '_template'.includes(searchVal) || 'шаблон'.includes(searchVal);
        const atom = atoms[id];
        return atom.meta.id.toLowerCase().includes(searchVal) ||
               (atom.claim && atom.claim.toLowerCase().includes(searchVal)) ||
               atom.meta.type.toLowerCase().includes(searchVal);
    });

    filteredKeys.forEach(id => {
        const atom = atoms[id];
        const div = document.createElement('div');
        div.className = 'node-item' + (currentFile === atom.filename ? ' active' : '');
        div.addEventListener('click', () => {
            selectFile(atom.filename);
            setMobileTab('editor');
        });

        const claimDiv = document.createElement('div');
        claimDiv.className = 'node-claim-title';
        claimDiv.innerText = atom.filename === '_template.md'
            ? '⚙️ Эталонный шаблон (_template.md)'
            : (atom.claim || '(Без утверждения)');

        const metaRow = document.createElement('div');
        metaRow.className = 'node-meta-row';

        const idTag = document.createElement('span');
        idTag.className = 'node-id-tag';
        idTag.innerText = atom.filename === '_template.md' ? '_template.md' : atom.meta.id;

        const typeSpan = document.createElement('span');
        typeSpan.className = 'node-type type-' + (VALID_TYPES.has(atom.meta.type) ? atom.meta.type : 'hypothesis');
        typeSpan.innerText = atom.meta.type;

        metaRow.appendChild(idTag);
        metaRow.appendChild(typeSpan);

        div.appendChild(claimDiv);
        div.appendChild(metaRow);
        list.appendChild(div);
    });
}

function renderIssues(issues, rulesCount) {
    const list = document.getElementById('issue-list');
    list.innerHTML = '';

    const errors = issues.filter(i => i.type === 'error');
    const warns = issues.filter(i => i.type === 'warn');

    document.getElementById('stat-errors').innerText = errors.length;
    document.getElementById('stat-warns').innerText = warns.length;
    document.getElementById('stat-rules').innerText = rulesCount;

    const mobBadge = document.getElementById('mob-linter-badge');
    if (issues.length > 0) {
        mobBadge.innerText = issues.length;
        mobBadge.classList.remove('hidden');
    } else {
        mobBadge.classList.add('hidden');
    }

    if (issues.length === 0) {
        const okDiv = document.createElement('div');
        okDiv.className = 'issue ok';
        okDiv.innerHTML = '<span class="issue-title">✓ Система непротиворечива</span>На выбранном уровне строгости конфликтов не найдено.';
        list.appendChild(okDiv);
        return;
    }

    issues.forEach(issue => {
        const div = document.createElement('div');
        div.className = 'issue ' + issue.type;

        if (issue.targetFilename && files[issue.targetFilename]) {
            div.classList.add('clickable');
            div.title = 'Нажмите, чтобы открыть ' + issue.targetFilename;
            div.addEventListener('click', () => {
                selectFile(issue.targetFilename);
                setMobileTab('editor');
                document.getElementById('editor').focus();
            });
        }

        const titleSpan = document.createElement('span');
        titleSpan.className = 'issue-title';
        titleSpan.innerText = issue.title;

        const textNode = document.createTextNode(issue.text);

        div.appendChild(titleSpan);
        div.appendChild(textNode);
        list.appendChild(div);
    });
}

function selectFile(filename) {
    currentFile = filename;
    document.getElementById('current-filename').innerText = filename;
    document.getElementById('btn-rename').style.display = filename === '_template.md' ? 'none' : 'inline-block';
    document.getElementById('editor').value = files[filename];
    hideAutocomplete();
    runLinter();
}

async function onEditorInput() {
    if (!currentFile) return;
    const editor = document.getElementById('editor');
    const text = editor.value;
    files[currentFile] = text;
    updateAutocomplete();
    runLinter();
    const res = await mindStorage.saveSingleFile(currentFile, text, files);
    setStatus(res.status);
}

// --- АВТОПОДСТАНОВКА [[ССЫЛОК]] ---
function updateAutocomplete() {
    const editor = document.getElementById('editor');
    const cursor = editor.selectionStart;
    const textBefore = editor.value.slice(0, cursor);
    const match = textBefore.match(/\[\[([^\[\]\r\n]*)$/);

    if (!match) {
        hideAutocomplete();
        return;
    }

    const query = match[1].toLowerCase().trim();
    const candidates = Object.values(cachedAtoms).filter(atom => {
        if (atom.filename === '_template.md' || atom.filename === currentFile) return false;
        if (!query) return true;
        return atom.meta.id.toLowerCase().includes(query) ||
               (atom.claim && atom.claim.toLowerCase().includes(query));
    });

    if (candidates.length === 0) {
        hideAutocomplete();
        return;
    }

    acMatches = candidates.slice(0, 8);
    acSelectedIndex = 0;
    renderAutocomplete();
}

function renderAutocomplete() {
    const popup = document.getElementById('autocomplete-popup');
    popup.innerHTML = '<div class="ac-header">Выберите узел (↑↓, Enter/Tab — вставить, Esc — закрыть)</div>';

    acMatches.forEach((atom, idx) => {
        const item = document.createElement('div');
        item.className = 'ac-item' + (idx === acSelectedIndex ? ' selected' : '');

        const top = document.createElement('div');
        top.className = 'ac-item-top';

        const idSpan = document.createElement('strong');
        idSpan.innerText = atom.meta.id;

        const typeSpan = document.createElement('span');
        typeSpan.className = 'node-type type-' + (VALID_TYPES.has(atom.meta.type) ? atom.meta.type : 'hypothesis');
        typeSpan.innerText = atom.meta.type;

        top.appendChild(idSpan);
        top.appendChild(typeSpan);

        const claimDiv = document.createElement('div');
        claimDiv.className = 'ac-item-claim';
        claimDiv.innerText = atom.claim || '(Без утверждения)';

        item.appendChild(top);
        item.appendChild(claimDiv);

        item.addEventListener('mousedown', (e) => {
            e.preventDefault();
            applyAutocomplete(atom.meta.id);
        });

        popup.appendChild(item);
    });

    popup.classList.remove('hidden');
}

function hideAutocomplete() {
    const popup = document.getElementById('autocomplete-popup');
    if (popup) popup.classList.add('hidden');
    acMatches = [];
}

async function applyAutocomplete(selectedId) {
    const editor = document.getElementById('editor');
    const cursor = editor.selectionStart;
    const text = editor.value;
    const textBefore = text.slice(0, cursor);
    const textAfter = text.slice(cursor);

    const openIdx = textBefore.lastIndexOf('[[');
    if (openIdx === -1) return;

    const afterClean = textAfter.startsWith(']]') ? textAfter.slice(2) : textAfter;
    const newText = textBefore.slice(0, openIdx) + '[[' + selectedId + ']]' + afterClean;
    const newCursor = openIdx + selectedId.length + 4;

    editor.value = newText;
    editor.setSelectionRange(newCursor, newCursor);
    hideAutocomplete();

    files[currentFile] = newText;
    runLinter();
    const res = await mindStorage.saveSingleFile(currentFile, newText, files);
    setStatus(res.status);
}

function handleEditorKeydown(e) {
    const popup = document.getElementById('autocomplete-popup');
    if (popup.classList.contains('hidden') || acMatches.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        acSelectedIndex = (acSelectedIndex + 1) % acMatches.length;
        renderAutocomplete();
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        acSelectedIndex = (acSelectedIndex - 1 + acMatches.length) % acMatches.length;
        renderAutocomplete();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyAutocomplete(acMatches[acSelectedIndex].meta.id);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        hideAutocomplete();
    }
}

// --- СОЗДАНИЕ, ПЕРЕИМЕНОВАНИЕ И СЖАТИЕ ---
async function createNewAtom() {
    const selectedType = document.getElementById('new-atom-type').value || 'hypothesis';
    const tpl = selectedType === 'inbox'
        ? INBOX_TEMPLATE
        : (files['_template.md'] || DEFAULT_TEMPLATE);

    const autoId = generateNextId(files, selectedType);
    const filename = autoId + '.md';

    let newContent = tpl.replace(/^id:.*$/m, 'id: ' + autoId);
    newContent = newContent.replace(/^type:.*$/m, 'type: ' + selectedType);

    files[filename] = newContent;
    selectFile(filename);
    setMobileTab('editor');

    const res = await mindStorage.saveSingleFile(filename, newContent, files);
    setStatus(res.status);

    document.getElementById('editor').focus();
}

async function performAtomRename(oldId, newId) {
    const newFilename = newId + '.md';
    if (files[newFilename]) {
        alert('Узел с ID "' + newId + '" уже существует!');
        return;
    }

    const updatedFiles = {};
    for (const [fname, content] of Object.entries(files)) {
        if (fname === currentFile) {
            updatedFiles[newFilename] = replaceIdReferences(content, oldId, newId, true);
        } else {
            updatedFiles[fname] = replaceIdReferences(content, oldId, newId, false);
        }
    }

    const oldFilename = currentFile;
    files = updatedFiles;

    for (const [fname, content] of Object.entries(files)) {
        await mindStorage.saveSingleFile(fname, content, files);
    }
    await mindStorage.deleteSingleFile(oldFilename, files);

    selectFile(newFilename);
}

async function renameCurrentAtom() {
    if (!currentFile || currentFile === '_template.md') return;
    const currentAtom = parseAtom(currentFile, files[currentFile]);
    const oldId = currentAtom.meta.id;

    const input = prompt('Введите новый ID для узла "' + oldId + '" (латиница, цифры, дефис):', oldId);
    if (!input) return;

    const newId = input.toLowerCase().trim().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!newId || newId === oldId) return;

    await performAtomRename(oldId, newId);
}

async function syncPrefixWithType() {
    if (!currentFile || currentFile === '_template.md') return;
    const btn = document.getElementById('btn-sync-prefix');
    const suggestedId = btn.dataset.suggestedId;
    if (!suggestedId) return;

    const currentAtom = parseAtom(currentFile, files[currentFile]);
    await performAtomRename(currentAtom.meta.id, suggestedId);
}

async function compactNumbering() {
    const groups = { ax: [], rl: [], fc: [], hy: [], dp: [], in: [] };

    for (const [fname, content] of Object.entries(files)) {
        if (fname === '_template.md') continue;
        const atom = parseAtom(fname, content);
        const match = atom.meta.id.match(/^(ax|rl|fc|hy|dp|in)-(\d+)$/);
        if (match && atom.meta.id === atom.expectedId) {
            groups[match[1]].push({
                fname,
                oldId: atom.meta.id,
                num: parseInt(match[2], 10)
            });
        }
    }

    const renameMap = {};
    for (const [prefix, items] of Object.entries(groups)) {
        items.sort((a, b) => a.num - b.num);
        items.forEach((item, index) => {
            const targetId = prefix + '-' + String(index + 1).padStart(3, '0');
            if (item.oldId !== targetId) {
                renameMap[item.oldId] = targetId;
            }
        });
    }

    const changesCount = Object.keys(renameMap).length;
    if (changesCount === 0) {
        alert('Пробелов в нумерации не найдено. Все номера уже идут подряд.');
        return;
    }

    const previewList = Object.entries(renameMap)
        .map(([oldId, newId]) => oldId + ' → ' + newId)
        .join('\n');

    if (!confirm('Будет переименовано узлов: ' + changesCount + '\n\n' + previewList + '\n\nВсе ссылки в базе обновятся автоматически. Продолжить?')) {
        return;
    }

    const tempTokens = {};
    Object.keys(renameMap).forEach((oldId, idx) => {
        tempTokens[oldId] = '__COMPACT_TMP_' + idx + '__';
    });

    const newFiles = {};
    const oldFilesToDelete = [];
    let nextCurrentFile = currentFile;

    for (const [fname, content] of Object.entries(files)) {
        if (fname === '_template.md') {
            newFiles[fname] = content;
            continue;
        }

        const atom = parseAtom(fname, content);
        const oldId = atom.meta.id;
        const newId = renameMap[oldId] || oldId;
        const newFilename = newId + '.md';

        let updatedContent = content;

        for (const [oId, tmpToken] of Object.entries(tempTokens)) {
            updatedContent = replaceIdReferences(updatedContent, oId, tmpToken, oId === oldId);
        }

        for (const [oId, tmpToken] of Object.entries(tempTokens)) {
            const finalId = renameMap[oId];
            updatedContent = replaceIdReferences(updatedContent, tmpToken, finalId, oId === oldId);
        }

        newFiles[newFilename] = updatedContent;

        if (fname !== newFilename) {
            oldFilesToDelete.push(fname);
            if (currentFile === fname) {
                nextCurrentFile = newFilename;
            }
        }
    }

    files = newFiles;

    for (const [fname, content] of Object.entries(files)) {
        await mindStorage.saveSingleFile(fname, content, files);
    }
    for (const oldFname of oldFilesToDelete) {
        await mindStorage.deleteSingleFile(oldFname, files);
    }

    selectFile(nextCurrentFile);
    alert('Нумерация сжата! Обновлено файлов: ' + changesCount);
}

async function syncWithTemplate() {
    const tplRaw = files['_template.md'];
    if (!tplRaw) {
        alert('Файл _template.md не найден.');
        return;
    }

    const tplParsed = parseAtom('_template.md', tplRaw);
    const tplStructure = extractSections(tplParsed.body);

    let updatedCount = 0;
    for (const [fname, content] of Object.entries(files)) {
        if (fname === '_template.md') continue;
        const atom = parseAtom(fname, content);
        const nodeStructure = extractSections(atom.body);

        const yamlLines = ['---'];
        for (const [k, defaultVal] of Object.entries(tplParsed.meta)) {
            if (k === 'filename') continue;
            let val = atom.meta[k] !== undefined ? atom.meta[k] : defaultVal;
            if (Array.isArray(val)) {
                val = '[' + val.join(', ') + ']';
            }
            yamlLines.push(k + ': ' + val);
        }
        yamlLines.push('---', '');

        const bodyLines = [];
        const usedHeaders = new Set();
        tplStructure.order.forEach(header => {
            usedHeaders.add(header);
            const text = nodeStructure.sections[header] !== undefined
                ? nodeStructure.sections[header]
                : tplStructure.sections[header];
            bodyLines.push(header, text, '');
        });

        nodeStructure.order.forEach(header => {
            if (!usedHeaders.has(header)) {
                bodyLines.push(header + ' (Архив)', nodeStructure.sections[header], '');
            }
        });

        const newContent = yamlLines.join('\n') + bodyLines.join('\n').trim();
        files[fname] = newContent;
        await mindStorage.saveSingleFile(fname, newContent, files);
        updatedCount++;
    }

    if (currentFile) {
        document.getElementById('editor').value = files[currentFile];
    }
    runLinter();
    alert('Синхронизировано файлов по шаблону: ' + updatedCount);
}

// --- РАБОТА С ПАПКОЙ И ИМПОРТ/РАЗВЕРТЫВАНИЕ JSON ---
async function openLocalFolder() {
    try {
        const res = await mindStorage.openLocalFolder();
        files = res.files;
        setStatus(res.status);
        const firstFile = Object.keys(files).find(f => f !== '_template.md') || '_template.md';
        selectFile(firstFile);
    } catch (e) {
        if (e.message === 'UNSUPPORTED_API') {
            alert('Прямой доступ к папкам не поддерживается на этом устройстве/браузере.\n\nИспользуйте кнопку «📥 Импорт .json» для загрузки базы и «⚡ Собрать .json» для сохранения.');
        } else {
            console.log('Отмена выбора папки');
        }
    }
}

function triggerJsonImport() {
    const input = document.getElementById('json-file-input');
    input.value = '';
    input.click();
}

function handleJsonFileSelected(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
        try {
            const importedFiles = mindStorage.parseWorldviewJsonText(ev.target.result);
            const count = Object.keys(importedFiles).filter(f => f !== '_template.md').length;

            if (!confirm('Загрузить базу из "' + file.name + '" (узлов: ' + count + ')?\nТекущие несохраненные данные в браузере будут заменены.')) {
                return;
            }

            files = importedFiles;
            mindStorage.dirHandle = null; // Отвязываем старую папку, чтобы случайно не перезаписать её без подтверждения
            mindStorage.saveToBrowserCache(files);
            setStatus('📥 Загружен ' + file.name);

            const firstFile = Object.keys(files).find(f => f !== '_template.md') || '_template.md';
            selectFile(firstFile);
            setMobileTab('sidebar');
        } catch (err) {
            alert('Ошибка чтения JSON: ' + err.message);
        }
    };
    reader.readAsText(file);
}

async function unpackJsonToFolder() {
    if (!mindStorage.isDirectoryPickerSupported()) {
        alert('Развертывание в папку доступно только в десктопных браузерах (Chrome, Edge, Opera) на ПК.');
        return;
    }

    const mdCount = Object.keys(files).filter(f => f.endsWith('.md')).length;
    const cleanExtra = confirm(
        'Выберите целевую папку на компьютере, куда развернуть ' + mdCount + ' файлов (.md).\n\n' +
        'Нажмите ОК, чтобы также УДАЛИТЬ из целевой папки старые .md-файлы, которых больше нет в этой базе (полная синхронизация).\n' +
        'Нажмите Отмена, чтобы просто записать/обновить файлы без удаления лишних.'
    );

    try {
        const res = await mindStorage.unpackToFolder(files, cleanExtra);
        setStatus(res.status);
        alert('Готово! В папку "' + res.folderName + '" развернуто файлов: ' + res.writtenCount + '.\nТеперь папка подключена для автосохранения.');
    } catch (e) {
        if (e.name !== 'AbortError') {
            alert('Ошибка при развертывании в папку: ' + e.message);
        }
    }
}

function downloadCurrentMd() {
    if (!currentFile || !files[currentFile]) return;
    downloadFile(files[currentFile], currentFile, 'text/markdown;charset=utf-8');
}

function buildWorldviewJson() {
    const bundle = {
        compiled_at: new Date().toISOString(),
        files: files
    };
    downloadFile(JSON.stringify(bundle, null, 2), 'mindide_backup.json', 'application/json');
}

function exportDataset() {
    const lines = [];
    for (const [fname, content] of Object.entries(files)) {
        if (fname === '_template.md') continue;
        const atom = parseAtom(fname, content);
        if (atom.meta.type === 'axiom' || atom.meta.type === 'rule') {
            const deps = Array.isArray(atom.meta.depends_on) && atom.meta.depends_on.length > 0
                ? atom.meta.depends_on.join(', ')
                : 'базовая аксиома';
            const record = {
                instruction: 'Как следует действовать или рассуждать в контексте: ' + atom.meta.id + '?',
                context: 'Тип: ' + atom.meta.type + '. Опирается на: ' + deps + '.',
                response: atom.body
            };
            lines.push(JSON.stringify(record));
        }
    }
    downloadFile(lines.join('\n'), 'mindide_dataset.jsonl', 'application/jsonl');
}

function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateDatasetReadiness() {
    let cleanAtomsCount = 0;
    let totalChars = 0;

    for (const [fname, content] of Object.entries(files)) {
        if (fname === '_template.md') continue;
        const atom = parseAtom(fname, content);
        if (atom.meta.type === 'axiom' || atom.meta.type === 'rule' || atom.meta.type === 'fact') {
            cleanAtomsCount++;
            totalChars += (atom.body || '').trim().length;
        }
    }

    const approxTokens = Math.round(totalChars / 3.8);
    const maxScale = 1500000;
    const pct = Math.min(100, Math.round((totalChars / maxScale) * 1000) / 10);

    let stageText = 'Сбор ядра (< 150к)';
    if (totalChars >= 1500000) stageText = 'Запас достигнут (1.5М+)';
    else if (totalChars >= 800000) stageText = 'Зона 3: Запас (800к–1.5М)';
    else if (totalChars >= 150000) stageText = 'Зона 2: Оптимум (150к–800к)';

    document.getElementById('dr-atoms-count').innerText = cleanAtomsCount;
    document.getElementById('dr-chars-count').innerText = totalChars.toLocaleString('ru-RU');
    document.getElementById('dr-tokens-count').innerText = approxTokens.toLocaleString('ru-RU');
    document.getElementById('dr-bar-fill').style.width = pct + '%';
    document.getElementById('dr-stage-badge').innerText = stageText;
}

function openHelpModal() {
    updateDatasetReadiness();
    document.getElementById('help-modal').classList.remove('hidden');
}

function closeHelpModal() {
    document.getElementById('help-modal').classList.add('hidden');
}
function openGraphModal() {
    mindGraph.open(cachedAtoms, currentFile);
}

function openNodeFromGraph(filename) {
    mindGraph.close();
    if (filename && files[filename]) {
        selectFile(filename);
        setMobileTab('editor');
        document.getElementById('editor').focus();
    }
}

async function initApp() {
    // 1. Offline-First: сначала проверяем сохранённую базу в localStorage браузера
    const cached = mindStorage.loadFromBrowserCache();
    if (cached && Object.keys(cached).length > 0) {
        files = cached;
        setStatus('💾 Восстановлено из браузера');
    } else {
        // 2. Если локальная база пуста — однократно пробуем подгрузить стартовый worldview.json с сервера
        let loadedFromServer = false;
        try {
            const res = await fetch('./worldview.json');
            if (res.ok) {
                const data = await res.json();
                if (data && data.files) {
                    files = data.files;
                    mindStorage.saveToBrowserCache(files);
                    loadedFromServer = true;
                    setStatus('🌐 Загружено с сервера');
                }
            }
        } catch (e) {
            // Офлайн или нет стартового файла на сервере
        }

        if (!loadedFromServer) {
            mindStorage.saveToBrowserCache(files);
            setStatus('💾 Локальный буфер браузера');
        }
    }

    const firstFile = Object.keys(files).find(f => f !== '_template.md') || '_template.md';
    selectFile(firstFile);
}

document.getElementById('strictness-level').addEventListener('change', runLinter);
document.getElementById('node-search').addEventListener('input', () => renderSidebar(cachedAtoms));
document.getElementById('btn-open').addEventListener('click', openLocalFolder);
document.getElementById('btn-import-json').addEventListener('click', triggerJsonImport);
document.getElementById('json-file-input').addEventListener('change', handleJsonFileSelected);
document.getElementById('btn-unpack-folder').addEventListener('click', unpackJsonToFolder);

document.getElementById('btn-sync').addEventListener('click', syncWithTemplate);
document.getElementById('btn-compact').addEventListener('click', compactNumbering);
document.getElementById('btn-new').addEventListener('click', createNewAtom);
document.getElementById('btn-rename').addEventListener('click', renameCurrentAtom);
document.getElementById('btn-download-md').addEventListener('click', downloadCurrentMd);
document.getElementById('btn-sync-prefix').addEventListener('click', syncPrefixWithType);
document.getElementById('btn-build').addEventListener('click', buildWorldviewJson);
document.getElementById('btn-dataset').addEventListener('click', exportDataset);
document.getElementById('btn-graph').addEventListener('click', openGraphModal);
document.getElementById('btn-close-graph').addEventListener('click', () => mindGraph.close());
document.getElementById('btn-graph-reset').addEventListener('click', () => mindGraph.resetCamera());
document.getElementById('btn-gp-open').addEventListener('click', () => {
    if (mindGraph.selectedNode) openNodeFromGraph(mindGraph.selectedNode.filename);
});
document.getElementById('btn-gp-close').addEventListener('click', () => {
    mindGraph.selectedNode = null;
    mindGraph.updatePreview(null);
});
mindGraph.init(openNodeFromGraph);

document.getElementById('btn-help').addEventListener('click', openHelpModal);
document.getElementById('btn-close-help').addEventListener('click', closeHelpModal);

document.querySelectorAll('.mobile-tab').forEach(btn => {
    btn.addEventListener('click', () => setMobileTab(btn.dataset.tab));
});

document.getElementById('help-modal').addEventListener('click', (e) => {
    if (e.target.id === 'help-modal') closeHelpModal();
});
document.getElementById('graph-modal').addEventListener('click', (e) => {
    if (e.target.id === 'graph-modal') mindGraph.close();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!document.getElementById('graph-modal').classList.contains('hidden')) {
            mindGraph.close();
        } else if (!document.getElementById('help-modal').classList.contains('hidden')) {
            closeHelpModal();
        }
    }
});


document.getElementById('editor').addEventListener('input', onEditorInput);
document.getElementById('editor').addEventListener('keydown', handleEditorKeydown);
document.getElementById('editor').addEventListener('blur', () => setTimeout(hideAutocomplete, 150));

initApp();
