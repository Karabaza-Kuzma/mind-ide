const DEFAULT_TEMPLATE = [
    "---",
    "id: new-node",
    "type: hypothesis",
    "depends_on: []",
    "contradicts: []",
    "---",
    "",
    "# Утверждение (Claim)",
    "Если [условие или ситуация], то [конкретный вывод или действие]. (Одна мысль, без «всегда/никогда» и размытых оценок вроде «хорошо/правильно».)",
    "",
    "# Основание (Warrant)",
    "Почему это верно? Логика, механизм работы или ссылка на [[другой-узел]].",
    "",
    "# Границы (Scope)",
    "В каких случаях это правило НЕ работает? Укажите исключения и контекст.",
    "",
    "# Критерий опровержения (Falsification)",
    "Какое наблюдаемое событие или факт в реальности докажет, что я ошибаюсь?"
].join("\n");

const INBOX_TEMPLATE = [
    "---",
    "id: in-001",
    "type: inbox",
    "depends_on: []",
    "contradicts: []",
    "---",
    "",
    "# Утверждение (Claim)",
    "Запишите сырую мысль или наблюдение в свободной форме, чтобы разобрать позже."
].join("\n");

const VALID_TYPES = new Set(['axiom', 'rule', 'fact', 'hypothesis', 'deprecated', 'inbox', 'template']);

const TYPE_PREFIXES = {
    axiom: 'ax',
    rule: 'rl',
    fact: 'fc',
    hypothesis: 'hy',
    deprecated: 'dp',
    inbox: 'in'
};


function generateNextId(filesMap, type = 'hypothesis') {
    const prefix = TYPE_PREFIXES[type] || 'hy';
    const regex = new RegExp('^' + prefix + '-(\\d+)$');
    let maxNum = 0;

    for (const [fname, content] of Object.entries(filesMap)) {
        if (fname === '_template.md') continue;
        const atom = parseAtom(fname, content);
        const candidates = [atom.meta.id, atom.expectedId];
        candidates.forEach(c => {
            const m = String(c).match(regex);
            if (m) {
                const num = parseInt(m[1], 10);
                if (num > maxNum) maxNum = num;
            }
        });
    }

    const nextNum = String(maxNum + 1).padStart(3, '0');
    return prefix + '-' + nextNum;
}

function cleanYamlScalar(val) {
    let cleaned = val.trim();
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
        (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
        cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
}

function extractSections(mdBody) {
    const sections = {};
    const order = [];
    const parts = mdBody.split(/(?=^# )/m);
    parts.forEach(part => {
        const trimmed = part.trim();
        if (!trimmed) return;
        const lines = trimmed.split(/\r?\n/);
        const header = lines[0].trim();
        const content = lines.slice(1).join('\n').trim();
        sections[header] = content;
        order.push(header);
    });
    return { sections, order };
}

function parseAtom(filename, content) {
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/);
    const expectedId = filename.replace(/\.md$/i, '');

    let meta = {
        id: expectedId,
        type: filename === '_template.md' ? 'template' : 'hypothesis',
        depends_on: [],
        contradicts: []
    };
    let hasYaml = false;
    let body = content;

    if (match) {
        hasYaml = true;
        body = (match[2] || '').trim();
        const yamlLines = match[1].split(/\r?\n/);
        let currentListKey = null;

        yamlLines.forEach(rawLine => {
            const line = rawLine.replace(/\s+#.*$/, '');
            if (!line.trim()) return;

            const listMatch = line.match(/^\s*-\s+(.*)$/);
            if (listMatch && currentListKey) {
                const item = cleanYamlScalar(listMatch[1]);
                if (item && Array.isArray(meta[currentListKey])) {
                    meta[currentListKey].push(item);
                }
                return;
            }

            const colonIdx = line.indexOf(':');
            if (colonIdx === -1) return;

            const k = line.slice(0, colonIdx).trim();
            const vRaw = line.slice(colonIdx + 1).trim();

            if (!k) return;

            if (vRaw === '') {
                if (k === 'depends_on' || k === 'contradicts') {
                    meta[k] = [];
                    currentListKey = k;
                } else {
                    meta[k] = '';
                    currentListKey = null;
                }
            } else if (vRaw.startsWith('[') && vRaw.endsWith(']')) {
                currentListKey = null;
                meta[k] = vRaw
                    .slice(1, -1)
                    .split(',')
                    .map(s => cleanYamlScalar(s))
                    .filter(Boolean);
            } else {
                currentListKey = null;
                meta[k] = cleanYamlScalar(vRaw);
            }
        });
    }

    if (filename === '_template.md') {
        meta.id = '_template';
        meta.type = 'template';
    }

    const { sections, order } = extractSections(body);

    const claimHeader = order.find(h => /^# Утверждение/i.test(h));
    const claim = claimHeader ? sections[claimHeader] : (body.split(/\r?\n/)[0] || '');

    const wikiLinks = [];
    const linkRegex = /\[\[([^\[\]|]+)(?:\|[^\[\]]+)?\]\]/g;
    let linkMatch;
    while ((linkMatch = linkRegex.exec(body)) !== null) {
        const target = linkMatch[1].trim();
        if (target && !wikiLinks.includes(target)) {
            wikiLinks.push(target);
        }
    }

    return {
        filename,
        expectedId,
        hasYaml,
        meta,
        body,
        sections,
        sectionOrder: order,
        claim,
        wikiLinks,
        raw: content
    };
}

function getSectionContent(atom, prefixRegex) {
    const header = atom.sectionOrder.find(h => prefixRegex.test(h));
    return header ? atom.sections[header] : null;
}

function isPlaceholderOrEmpty(text, templateText) {
    if (!text) return true;
    const normText = text.replace(/\s+/g, ' ').trim();
    if (!normText || normText === 'Не указаны.' || normText === 'Не указано.') return true;
    if (templateText) {
        const normTpl = templateText.replace(/\s+/g, ' ').trim();
        if (normText === normTpl) return true;
    }
    return false;
}

function replaceIdReferences(content, oldId, newId, isSelf) {
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/);
    if (!match) return content;

    let yaml = match[1];
    let body = match[2] || '';

    if (isSelf) {
        yaml = yaml.replace(new RegExp('^id:\\s*' + escapeRegExp(oldId) + '\\s*$', 'm'), 'id: ' + newId);
    }

    yaml = yaml.replace(
        new RegExp('(\\[|,|\\s|-)(' + escapeRegExp(oldId) + ')(?=,|\\]|\\s|$)', 'g'),
        '$1' + newId
    );

    body = body.replace(
        new RegExp('\\[\\[' + escapeRegExp(oldId) + '(\\|[^\\[\\]]+)?\\]\\]', 'g'),
        '[[' + newId + '$1]]'
    );

    return '---\n' + yaml + '\n---\n' + body;
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
