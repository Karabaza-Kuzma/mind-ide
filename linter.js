function analyzeClaimFormulation(claimText) {
    const warnings = [];
    if (!claimText) return warnings;

    const clean = claimText.replace(/\s+/g, ' ').trim();

    // 1. Проверка атомарности: несколько предложений или склейка мыслей
    const withoutAbbr = clean
        .replace(/\bт\.\s*(?:д|п|е|к|н)\./gi, 'abbr')
        .replace(/\b(?:др|пр|см|напр|рис|г|гг|в|вв)\./gi, 'abbr')
        .replace(/\d+\.\d+/g, 'num');

    const sentences = withoutAbbr
        .split(/[.!?]+(?:\s+|$)/)
        .map(s => s.trim())
        .filter(Boolean);

    if (sentences.length > 1) {
        warnings.push({
            reason: 'несколько предложений (' + sentences.length + ')',
            hint: 'Разбейте узел на отдельные атомы (1 атом = 1 законченная мысль) или перенесите пояснение в # Основание.'
        });
    } else if (clean.includes(';') || /\b(?:а также|и при этом|кроме того|одновременно с этим)\b/i.test(clean)) {
        warnings.push({
            reason: 'склейка двух утверждений (точка с запятой или связка «а также / и при этом»)',
            hint: 'Если в утверждении два действия или вывода, разделите их на два независимых узла.'
        });
    }

    // 2. Детектор абсолютных кванторов всеобщности
    const quantifiersRegex = /(^|[^а-яёa-z0-9-])(всегда|никогда|любой|любая|любое|любые|любого|любых|любым|все|всех|всем|никто|ничто|никого|ничего|абсолютно|стопроцентно|гарантированно)(?=$|[^а-яёa-z0-9-])/gi;
    const foundQuantifiers = new Set();
    let qMatch;
    while ((qMatch = quantifiersRegex.exec(clean)) !== null) {
        foundQuantifiers.add(qMatch[2].toLowerCase());
    }

    if (foundQuantifiers.size > 0) {
        warnings.push({
            reason: 'абсолютный квантор (' + Array.from(foundQuantifiers).join(', ') + ')',
            hint: 'Абсолютное утверждение опровергается одним контрпримером. Смягчите формулировку или жестко зафиксируйте исключения в # Границы.'
        });
    }

    // 3. Детектор размытых субъективных оценок без операциональных критериев
    const vagueRegex = /(^|[^а-яёa-z0-9-])(хороший|хорошая|хорошее|хорошие|хорошо|плохой|плохая|плохое|плохие|плохо|правильный|правильная|правильное|правильно|неправильно|лучший|лучшая|лучшее|лучше|оптимальный|оптимально|качественный|качественно|эффективный|эффективно|эффективнее|успешный|успешнее|важно|полезно|вредно)(?=$|[^а-яёa-z0-9-])/gi;
    const foundVague = new Set();
    let vMatch;
    while ((vMatch = vagueRegex.exec(clean)) !== null) {
        foundVague.add(vMatch[2].toLowerCase());
    }

    if (foundVague.size > 0) {
        warnings.push({
            reason: 'размытая оценка (' + Array.from(foundVague).join(', ') + ')',
            hint: 'Замените оценочное слово на наблюдаемый признак или метрику, чтобы утверждение можно было проверить.'
        });
    }

    return warnings;
}

function validateWorldview(filesMap, level) {
    const atoms = {};
    const issues = [];
    let rulesCount = 0;

    const tplRaw = filesMap['_template.md'] || DEFAULT_TEMPLATE;
    const tplAtom = parseAtom('_template.md', tplRaw);
    const tplClaim = getSectionContent(tplAtom, /^# Утверждение/i);
    const tplWarrant = getSectionContent(tplAtom, /^# Основание/i);
    const tplScope = getSectionContent(tplAtom, /^# Границы/i);
    const tplFalsification = getSectionContent(tplAtom, /^# Критерий опровержения/i);

    for (const [fname, content] of Object.entries(filesMap)) {
        const atom = parseAtom(fname, content);

        if (fname !== '_template.md') {
            if (!atom.hasYaml) {
                issues.push({
                    type: 'error',
                    targetFilename: fname,
                    title: '[' + fname + '] Отсутствует YAML-шапка',
                    text: 'Файл должен начинаться с блока метаданных --- ... ---.'
                });
            }

            if (atom.meta.id !== atom.expectedId) {
                issues.push({
                    type: 'warn',
                    targetFilename: fname,
                    title: '[' + fname + '] Рассинхрон ID и файла',
                    text: 'В YAML указан id "' + atom.meta.id + '", а файл называется "' + fname + '". Приведите их к единому виду.'
                });
            }

            if (!VALID_TYPES.has(atom.meta.type)) {
                issues.push({
                    type: 'error',
                    targetFilename: fname,
                    title: '[' + atom.meta.id + '] Неизвестный тип узла',
                    text: 'Тип "' + atom.meta.type + '" не поддерживается. Используйте: axiom, rule, fact, hypothesis, inbox или deprecated.'
                });
            }

            if (atom.meta.type === 'inbox') {
                if (level >= 2) {
                    issues.push({
                        type: 'warn',
                        targetFilename: fname,
                        title: '[' + atom.meta.id + '] Неразобранная мысль (inbox)',
                        text: 'Черновик во входящих. Когда будет время, переведите его в axiom, rule, fact или hypothesis и заполните структуру.'
                    });
                }
                atoms[atom.meta.id] = atom;
                continue;
            }


            if (atoms[atom.meta.id]) {
                issues.push({
                    type: 'error',
                    targetFilename: fname,
                    title: '[' + atom.meta.id + '] Дубликат ID',
                    text: 'Узел с id "' + atom.meta.id + '" уже определен в файле "' + atoms[atom.meta.id].filename + '".'
                });
            }

            if (atom.meta.type === 'rule' || atom.meta.type === 'axiom') {
                rulesCount++;
            }
        }

        atoms[atom.meta.id] = atom;
    }

    function getAllAncestors(startId) {
        const ancestors = new Set();
        const startDeps = atoms[startId] && Array.isArray(atoms[startId].meta.depends_on)
            ? atoms[startId].meta.depends_on
            : [];
        const stack = [...startDeps];

        while (stack.length > 0) {
            const curr = stack.pop();
            if (ancestors.has(curr) || curr === startId) continue;
            ancestors.add(curr);
            const currAtom = atoms[curr];
            if (currAtom && Array.isArray(currAtom.meta.depends_on)) {
                currAtom.meta.depends_on.forEach(d => {
                    if (!ancestors.has(d)) stack.push(d);
                });
            }
        }
        return ancestors;
    }

    const reportedDirectConflicts = new Set();

    for (const [id, atom] of Object.entries(atoms)) {
        if (atom.filename === '_template.md') continue;
        const isActive = atom.meta.type !== 'deprecated';
        const deps = Array.isArray(atom.meta.depends_on) ? atom.meta.depends_on : [];
        const contradicts = Array.isArray(atom.meta.contradicts) ? atom.meta.contradicts : [];

        // УРОВЕНЬ 1: Прямые конфликты, битые опоры, скрытые противоречия
        if (isActive) {
            contradicts.forEach(targetId => {
                const target = atoms[targetId];
                if (!target) {
                    issues.push({
                        type: 'warn',
                        targetFilename: atom.filename,
                        title: '[' + id + '] Битая ссылка в contradicts',
                        text: 'Указано противоречие с несуществующим узлом "' + targetId + '".'
                    });
                } else if (target.meta.type !== 'deprecated') {
                    const pairKey = [id, targetId].sort().join('::');
                    if (!reportedDirectConflicts.has(pairKey)) {
                        reportedDirectConflicts.add(pairKey);
                        issues.push({
                            type: 'error',
                            targetFilename: atom.filename,
                            title: 'КОНФЛИКТ: ' + id + ' ⚡ ' + targetId,
                            text: 'Оба утверждения активны! Понизьте статус одного до "deprecated" или уточните границы (Scope) и уберите связь.'
                        });
                    }

                    if (level >= 2) {
                        const targetContradicts = Array.isArray(target.meta.contradicts) ? target.meta.contradicts : [];
                        if (!targetContradicts.includes(id)) {
                            issues.push({
                                type: 'warn',
                                targetFilename: target.filename,
                                title: '[' + id + '] Односторонний конфликт',
                                text: 'Узел "' + id + '" указывает противоречие с "' + targetId + '", но в "' + targetId + '" нет обратной ссылки в contradicts.'
                            });
                        }
                    }
                }
            });
        }
        deps.forEach(depId => {
            if (depId === id) {
                issues.push({
                    type: 'error',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Самоссылка',
                    text: 'Узел не может опираться сам на себя в depends_on.'
                });
            } else if (!atoms[depId]) {
                issues.push({
                    type: 'error',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Ошибка опоры',
                    text: 'Узел опирается на несуществующий узел "' + depId + '".'
                });
            } else if (atoms[depId].meta.type === 'deprecated' && isActive) {
                issues.push({
                    type: 'error',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Опора на опровергнутое',
                    text: 'Активный узел опирается на "' + depId + '", который помечен как deprecated.'
                });
            }
        });

        // Скрытые конфликты в цепочках зависимостей
        if (isActive && deps.length > 0) {
            const ancestors = Array.from(getAllAncestors(id)).filter(aId => atoms[aId] && atoms[aId].meta.type !== 'deprecated');
            const hiddenPairs = new Set();

            for (let i = 0; i < ancestors.length; i++) {
                for (let j = i + 1; j < ancestors.length; j++) {
                    const a = ancestors[i];
                    const b = ancestors[j];
                    const aContra = Array.isArray(atoms[a].meta.contradicts) ? atoms[a].meta.contradicts : [];
                    const bContra = Array.isArray(atoms[b].meta.contradicts) ? atoms[b].meta.contradicts : [];

                    if (aContra.includes(b) || bContra.includes(a)) {
                        const hKey = [a, b].sort().join('::');
                        if (!hiddenPairs.has(hKey)) {
                            hiddenPairs.add(hKey);
                            issues.push({
                                type: 'error',
                                targetFilename: atom.filename,
                                title: '[' + id + '] Скрытый конфликт в фундаменте',
                                text: 'Цепочка зависимостей узла "' + id + '" одновременно опирается на конфликтующие узлы "' + a + '" и "' + b + '".'
                            });
                        }
                    }
                }
            }
        }

        // УРОВЕНЬ 2: Структурная полнота, границы, логическая форма Claim и [[ссылки]]
        if (level >= 2 && isActive) {
            if (atom.meta.type === 'rule' && deps.length === 0) {
                issues.push({
                    type: 'warn',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Правило без фундамента',
                    text: 'У правила пустое поле depends_on. Привяжите его к аксиоме/факту или переведите в "hypothesis".'
                });
            }

            const claimText = getSectionContent(atom, /^# Утверждение/i);
            const isClaimEmpty = isPlaceholderOrEmpty(claimText, tplClaim);
            if (isClaimEmpty) {
                issues.push({
                    type: 'error',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Пустое утверждение',
                    text: 'Заполните блок "# Утверждение (Claim)" — сформулируйте главную мысль узла.'
                });
            } else {
                const formWarnings = analyzeClaimFormulation(claimText);
                formWarnings.forEach(fw => {
                    issues.push({
                        type: 'warn',
                        targetFilename: atom.filename,
                        title: '[' + id + '] Форма утверждения: ' + fw.reason,
                        text: fw.hint
                    });
                });

                if ((atom.meta.type === 'rule' || atom.meta.type === 'hypothesis') &&
                    !/\bесли\b/i.test(claimText) && !/\bпри\s+условии\b/i.test(claimText)) {
                    issues.push({
                        type: 'warn',
                        targetFilename: atom.filename,
                        title: '[' + id + '] Непродукционная форма правила',
                        text: 'Попробуйте переписать утверждение в виде «Если [условие], то [действие/вывод]» — так проще проверять границы и опровержимость.'
                    });
                }
            }

            const warrantText = getSectionContent(atom, /^# Основание/i);
            if (atom.meta.type !== 'axiom' && isPlaceholderOrEmpty(warrantText, tplWarrant)) {
                issues.push({
                    type: 'warn',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Не заполнено основание',
                    text: 'Заполните блок "# Основание (Warrant)" — поясните логику или сошлитесь на [[другой-узел]].'
                });
            }

            const scopeText = getSectionContent(atom, /^# Границы/i);
            if (atom.meta.type !== 'fact' && isPlaceholderOrEmpty(scopeText, tplScope)) {
                issues.push({
                    type: 'warn',
                    targetFilename: atom.filename,
                    title: '[' + id + '] Риск догматизма',
                    text: 'Не заполнены границы применимости (Scope). Укажите, где это утверждение НЕ работает.'
                });
            }

            atom.wikiLinks.forEach(linkId => {
                const target = atoms[linkId];
                if (!target || linkId === '_template') {
                    issues.push({
                        type: 'warn',
                        targetFilename: atom.filename,
                        title: '[' + id + '] Битая [[ссылка]] в тексте',
                        text: 'В тексте указана ссылка [[' + linkId + ']], но такого узла не существует.'
                    });
                } else {
                    if (target.meta.type === 'deprecated') {
                        issues.push({
                            type: 'warn',
                            targetFilename: atom.filename,
                            title: '[' + id + '] Ссылка на deprecated в тексте',
                            text: 'Текст ссылается на опровергнутый узел [[' + linkId + ']].'
                        });
                    }
                    if (!deps.includes(linkId) && !contradicts.includes(linkId) && linkId !== id) {
                        issues.push({
                            type: 'warn',
                            targetFilename: atom.filename,
                            title: '[' + id + '] Неучтенная ссылка [[' + linkId + ']]',
                            text: 'Узел [[' + linkId + ']] упомянут в тексте, но не добавлен в depends_on (или contradicts).'
                        });
                    }
                }
            });
        }

        // УРОВЕНЬ 3: Эмпирика и Фальсифицируемость
        if (level >= 3 && isActive) {
            if (atom.meta.type === 'rule') {
                const hasFactSupport = deps.some(depId => atoms[depId] && atoms[depId].meta.type === 'fact');
                if (!hasFactSupport) {
                    issues.push({
                        type: 'error',
                        targetFilename: atom.filename,
                        title: '[' + id + '] Оторвано от практики',
                        text: 'На 3-м уровне правило обязано опираться минимум на один узел типа "fact" в depends_on.'
                    });
                }
            }

            if (atom.meta.type === 'rule' || atom.meta.type === 'hypothesis' || atom.meta.type === 'axiom') {
                const falsificationText = getSectionContent(atom, /^# Критерий опровержения/i);
                if (isPlaceholderOrEmpty(falsificationText, tplFalsification)) {
                    issues.push({
                        type: 'error',
                        targetFilename: atom.filename,
                        title: '[' + id + '] Нефальсифицируемая догма',
                        text: 'Заполните блок "# Критерий опровержения" — как именно реальность может доказать ошибочность этой мысли.'
                    });
                }
            }
        }
    }

    // Поиск всех уникальных логических циклов с указанием точного маршрута
    const foundCycles = [];
    const canonicalCycleKeys = new Set();

    function findCycles(currentId, path) {
        const atom = atoms[currentId];
        if (!atom || !Array.isArray(atom.meta.depends_on)) return;

        for (const depId of atom.meta.depends_on) {
            if (!atoms[depId] || depId === currentId) continue;

            const loopStartIdx = path.indexOf(depId);
            if (loopStartIdx !== -1) {
                const cycleNodes = path.slice(loopStartIdx);
                let minIdx = 0;
                for (let i = 1; i < cycleNodes.length; i++) {
                    if (cycleNodes[i] < cycleNodes[minIdx]) minIdx = i;
                }
                const normalized = [...cycleNodes.slice(minIdx), ...cycleNodes.slice(0, minIdx)];
                const canonicalKey = normalized.join('->');

                if (!canonicalCycleKeys.has(canonicalKey)) {
                    canonicalCycleKeys.add(canonicalKey);
                    foundCycles.push([...normalized, normalized[0]]);
                }
            } else if (path.length < 25) {
                findCycles(depId, [...path, depId]);
            }
        }
    }

    Object.keys(atoms)
        .filter(id => id !== '_template')
        .sort()
        .forEach(id => findCycles(id, [id]));

    foundCycles.forEach(cyclePath => {
        const firstAtom = atoms[cyclePath[0]];
        issues.push({
            type: 'error',
            targetFilename: firstAtom ? firstAtom.filename : null,
            title: 'Логический цикл',
            text: 'Круговая аргументация: ' + cyclePath.join(' → ')
        });
    });

    return { atoms, issues, rulesCount };
}
