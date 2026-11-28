var isStrict = (function() { return this === undefined; })();
if(isStrict){
    alert('Включен строгий режим в javascript, но использование закладок может работать только в нестрогом режиме.');
    console.log('Строгий режим включён:', isStrict);
}

// Основная метка: «здесь маркер». По ней маркер находится в DOM. Без неё scroll_to_BOOKMARK не смог бы найти закладку, а removeMarkers — убрать старую
var MARKER_ATTR = 'data-scroll-marker'; // Хранит накапливаемый порядковый номер очередной закладки
// Ставится только на созданный <span> (ветка 1 и ветка «нашли текст»). На помеченный существующий элемент не ставится.
var MARKER_DELETE_ATTR = 'data-scroll-marker-to_delete'; // Это метка: «наш <span>, можно удалять» или «ранее имевшийся элемент разметки, только снять метку».
var MARKER_PARAMS_ATTR = 'data-scroll-marker-params'; // Хранит строку параметров закладки
var markerCounter = 0;

// Cобираем ВСЕХ предков (до body/html), без фильтра по scrollTop/overflow.
// Список зависит только от DOM (глубины вложенности), а не от состояния прокрутки.
// Для непрокрученных предков scrollTop = 0; восстановление 0 - no-op (не проблема).
// Это делает число предков стабильным между постановкой и активацией (если DOM не менялся)/
// Используется и при постановке (сохранить scrollTop предков), и при активации (восстановить).
// Возвращает массив [ближайший, ..., дальний] (без body/html).
function collectScrollableAncestors(node) {
    var result = [];
    var cur = node;
    while (cur && cur !== document.body && cur !== document.documentElement) {
        result.push(cur);
        cur = cur.parentNode;
    }
    return result;
}

// Сериализовать массив scrollTop предков в строку "10,20,30" (снизу вверх).
function serializeScrollTops(arr) {
    var parts = [];
    for (var i = 0; i < arr.length; i++) {
        parts.push(arr[i].scrollTop || 0);
    }
    return parts.join(',');
}

// Разобрать строку "10,20,30" в массив чисел.
function parseScrollTops(str) {
    var result = [];
    if (!str) return result;
    var parts = str.split(',');
    for (var i = 0; i < parts.length; i++) {
        var num = parseFloat(parts[i]);
        result.push(isNaN(num) ? 0 : num);
    }
    return result;
}

// 1. Найти точку примерно в середине экрана и вставить туда маркер
function placeMarkerAtScreenCenter() {
    var x = window.innerWidth / 2;
    var y = window.innerHeight / 2;

    // Перед всей логикой убираем старые маркеры.
    // Если на странице уже есть элемент (или пустой span) с MARKER_ATTR - снимаем атрибут у существующего элемента или удаляем созданный нами span.
    removeMarkers(MARKER_ATTR);

    var node = null, offset = 0;
    if (document.caretPositionFromPoint) {
        var pos = document.caretPositionFromPoint(x, y);
        if (pos) {
            node = pos.offsetNode; offset = pos.offset;
        }
    } else if (document.caretRangeFromPoint) {
        var r = document.caretRangeFromPoint(x, y);
        if (r) {
            node = r.startContainer; offset = r.startOffset;
        }
    }

    if (!node) {
        logMarkerPoint(null, 'не найден ни текстовый узел, ни элемент в середине экрана (caretPositionFromPoint/caretRangeFromPoint вернули null)');
        console.log('В функции ' + arguments.callee.name + '()' + ' не получилось обнаружить ни текстовый узел, ни элемент в середине экрана. Поэтому обратная прокрутка с использованием вставки вспомогательного элемента "' + MARKER_ATTR + '" НЕ сработала.');
        return null;
    }

    // Если точка попала на "неподходящий" узел (комментарий, CDATA и т.п.), ищем ближайший слева текстовый узел или элемент и ставим точку там - как можно ближе к исходному node. Для этого поднимаемся по previousSibling, а если их нет -
    // идём вверх к родителю и продолжаем поиск слева.
    if (node.nodeType !== 3 && node.nodeType !== 1) {
        var origType = node.nodeType;
        logMarkerPoint(null, 'точка попала на узел типа ' + origType + ' (не текст и не элемент); ищем ближайший слева текст/элемент');
        node = findNearestLeftTextOrElement(node);
        if (!node) {
            logMarkerPoint(null, 'точка попала на узел типа ' + origType + ', а слева не нашлось ни текста, ни элемента');
            console.log('В функции ' + arguments.callee.name + '()' + ': точка попала на узел типа ' + origType + ', а слева не нашлось ни текста, ни элемента. Пометка "' + MARKER_ATTR + '" не выполнена. Прокрутка работать НЕ будет');
            return null;
        }
        // Если нашли элемент - offset не нужен; если текст - ставим offset в конец, чтобы точка была максимально близко к исходному узлу (справа от найденного текста).
        if (node.nodeType === 3) {
            offset = node.nodeValue.length;
        } else {
            offset = 0;
        }
        // ЛОГ: после поиска влево нашли подходящий узел — сообщаем, на какой именно.
        if (node.nodeType === 3) {
            logMarkerPoint(null, 'после поиска влево найден текстовый узел (родитель <' + node.parentNode.tagName + '>)');
        } else {
            logMarkerPoint(null, 'после поиска влево найден элемент <' + node.tagName + '>');
        }
    }

    if (node.nodeType === 3) {
        // --- ВЕТКА 1: текстовый узел ---
        // Создаём незаметный маркер
        var marker = document.createElement('span');
        marker.setAttribute(MARKER_ATTR, 'm' + (++markerCounter));
        // Второй, дополнительный атрибут, который однозначно говорит, что этот span создан нами и его можно удалять из DOM.
        marker.setAttribute(MARKER_DELETE_ATTR, '1');
        // Параметры маркера в строковом виде - для отладки. Для span-маркера offset не нужен:
        // прокрутка к span идёт по rect.top без смещения. Но данные храним для наглядности.
        // Сохраняем scrollTop всех предков (снизу вверх, начиная с родителя текстового узла).
        var ancestors1 = collectScrollableAncestors(node.parentNode);
        var ancestorsStr1 = serializeScrollTops(ancestors1);
        marker.setAttribute(MARKER_PARAMS_ATTR, 'tag_type:span;ancestors:' + ancestorsStr1);
        marker.style.cssText = 'display:inline;width:0;height:0;padding:0;margin:0;border:0;overflow:hidden; white-space: nowrap';
        marker.appendChild(document.createTextNode('\u200B')); // zero-width space, чтобы маркер имел позицию
        /* это - непечатаемый (невидимый) символ Unicode с нулевой шириной. В исходном коде может показываться в виде пробела (пустой строки). В Notepad++ не показывается. Его основное назначение - служить точкой потенциального переноса строки, но сам он не отображается на экране и не имеет видимого глифа. В редакторах кода и инструментах разработчика браузера он чаще всего просто игнорируется или выглядит как пустое место, которое невозможно отличить от обычного пробела или его отсутствия
         */
        // Разрезаем текстовый узел в найденной точке и вставляем маркер между частями
        var after = node.splitText(offset);
        node.parentNode.insertBefore(marker, after);

        // ЛОГ: создан span-маркер, вставлен в родительский элемент (имя тега родителя).
        logMarkerPoint('span-маркер (вставлен в <' + node.parentNode.tagName + '>)', null);

        return marker;
    }

    if (node.nodeType === 1) {
        // --- ВЕТКА 2: элемент ---
        // Помечаем сам элемент атрибутом MARKER_ATTR. Это не создаёт "мусорный" узел,
        // не разрезает текст и переживает нормализацию разметки лучше, чем вставленный span.
        // Но перед пометкой выполняем проверки, чтобы не пометить неподходящий элемент.

        // 2a. Не помечаем body/html, иначе прокрутка всегда будет к верху страницы.
        if (node === document.body || node === document.documentElement) {
            logMarkerPoint(null, 'точка попала на <' + node.tagName + '> (body/html), помечать нельзя');
            console.log('В функции ' + arguments.callee.name + '()' + ': точка попала на узел "' + node.tagName + '" (body/html). Пометка "' + MARKER_ATTR + '" не выполнена. Прокрутка не получится.');
            return null;
        }

        // Отладка: выводим, на какой именно элемент попала точка, чтобы понять, на какой именно тег попала точка - середина экрана
        logMarkerPoint(undefined, 'точка попала на элемент <' + node.tagName + '>'
            + (node.id ? ' id="' + node.id + '"' : '')
            + (node.getAttribute('class') ? ' class="' + node.getAttribute('class') + '"' : ''));

        // Определяем tag_type ДО проверки "слишком большой", чтобы для input/textarea/media
        // не применять порог maxAllowedHeight (их текст не в DOM, поиск текста бесполезен -
        // findNearestVisibleTextNode не увидит value textarea/input).
        // tag_type: input / textarea / media / element.
        // - input:    offsetY от начала content box (без border/padding), border/padding пересчитываются при прокрутке;
        // - textarea: offsetY от видимого верха content box (без scrollTop), scrollTop восстанавливается при прокрутке;
        // - media:    offsetRatio = (y - rect.top) / rect.height;
        // - element:  offsetY и offsetRatio от видимого верха (без scrollTop), scrollTop восстанавливается при прокрутке.
        // ИЗМЕНЕНО (п.5): приводим tagName к верхнему регистру для сравнения, чтобы SVG-элементы
        // (tagName в нижнем регистре: 'svg', 'path', 'circle') не путались с HTML и корректно
        // попадали в 'element'. Для HTML toUpperCase() возвращает то же ('DIV' -> 'DIV'),
        // для SVG ('svg' -> 'SVG'). Сравнение с 'INPUT'/'TEXTAREA'/'IMG'/... теперь единообразно.
        var tag = node.tagName.toUpperCase();
        var tagType = 'element';
        if (tag === 'INPUT') tagType = 'input';
        else if (tag === 'TEXTAREA') tagType = 'textarea';
        else if (tag === 'IMG' || tag === 'CANVAS' || tag === 'VIDEO' || tag === 'AUDIO') tagType = 'media';

        var elRect = node.getBoundingClientRect();

        // 2b. Порог "слишком большой" применяем ТОЛЬКО к обычным элементам (tagType === 'element').
        // Для input/textarea/media порог не применяем: сразу идём в 2c (пометка с параметрами).
        // Причина: текст input/textarea хранится в value, а не в текстовых узлах DOM, поэтому
        // findNearestVisibleTextNode для них заведомо бесполезен (не найдёт текст).
        var maxAllowedHeight = window.innerHeight / 4; // порог: четверть экрана
        if (tagType === 'element' && elRect.height > maxAllowedHeight) {
            // Ищем ближайший видимый текстовый узел в пределах 10% высоты экрана от y. Если нашли - ставим маркер в текст (как в ветке 1), а не помечаем большой контейнер.
            var found = findNearestVisibleTextNode(x, y, window.innerHeight * 0.1);
            if (!found) {
                // Текста рядом нет - не отменяем закладку, а помечаем сам родитель (ниже, в 2c) с учётом scrollTop родителя.
                logMarkerPoint(undefined, 'текста рядом с <' + node.tagName + '> нет (height=' + elRect.height + ' > ' + maxAllowedHeight + '); помечаем сам элемент с учётом scrollTop');
                // НЕ return null; управление идёт в 2c
            } else {
                // Найден текстовый узел и offset - создаём span-маркер (как в ветке 1).
                var marker2 = document.createElement('span');
                marker2.setAttribute(MARKER_ATTR, 'm' + (++markerCounter));
                // Второй атрибут - признак "наш span, можно удалять".
                marker2.setAttribute(MARKER_DELETE_ATTR, '1');
                // Параметры для отладки - span-маркер, смещение не нужно.
                // Сохраняем scrollTop всех предков (снизу вверх, начиная с родителя найденного текстового узла).
                var ancestors2 = collectScrollableAncestors(found.node.parentNode);
                var ancestorsStr2 = serializeScrollTops(ancestors2);
                marker2.setAttribute(MARKER_PARAMS_ATTR, 'tag_type:span;ancestors:' + ancestorsStr2);
                marker2.style.cssText = 'display:inline;width:0;height:0;padding:0;margin:0;border:0;overflow:hidden; white-space: nowrap';
                marker2.appendChild(document.createTextNode('\u200B')); // zero-width space, чтобы маркер имел позицию
                // found.node - текстовый узел; found.offset - позиция внутри него.
                var after2 = found.node.splitText(found.offset);
                found.node.parentNode.insertBefore(marker2, after2);

                // ЛОГ: создан span-маркер, вставлен в родительский элемент найденного текста.
                logMarkerPoint('span-маркер (вставлен в <' + found.node.parentNode.tagName + '>)', null);

                return marker2;
            }
        }

        // 2c. Помечаем элемент. Второй атрибут MARKER_DELETE_ATTR на элемент НЕ ставим: он признак только для созданного span-маркера.
        // Перед пометкой вычисляем и сохраняем параметры для последующей прокрутки.
        // tag_type уже определён выше (до 2b), чтобы для input/textarea/media не применять порог.

        // Для input/textarea/border/padding нужны, чтобы получить offsetY от content box.
        // getBoundingClientRect() не включает margin, поэтому margin не вычитаем.
        var borderTop = 0, paddingTop = 0;
        if (tagType === 'input' || tagType === 'textarea') {
            var cs = window.getComputedStyle(node);
            borderTop = parseFloat(cs.borderTopWidth) || 0;
            paddingTop = parseFloat(cs.paddingTop) || 0;
        }

        // offsetY: от начала content box (без border/padding).
        var offsetY = (y - elRect.top) - borderTop - paddingTop;
        // scrollTopAtSave - отдельно сохраняемый scrollTop (для textarea и element).
        var scrollTopAtSave = 0;

        // Для textarea и element offsetY больше НЕ включает scrollTop.
        // offsetY - смещение от ВИДИМОГО верха content box до точки.
        // scrollTop сохраняется отдельно (scrollTopAtSave) и восстанавливается при прокрутке
        // (в scrollMarkerToCenter), чтобы вернуть ту же строку/часть содержимого.
        // Причина: scrollTop - это внутренняя прокрутка элемента; она не влияет на позицию
        // элемента на странице (rect.top уже её учитывает). Включать scrollTop в offsetY нельзя,
        // иначе offsetInside при прокрутке страницы уводит элемент не туда.
        if (tagType === 'textarea' || tagType === 'element') {
            scrollTopAtSave = node.scrollTop;   // сохраняем отдельно, в offsetY НЕ добавляем
        }

        // offsetRatio: доля высоты. Для media - основной; для element - резервный; для input/textarea не нужен, но храним 0.
        // offsetRatio для element НЕ включает scrollTop (согласовано с offsetY:
        // оба - от видимого верха). scrollTop восстанавливается отдельно перед прокруткой.
        // Для непрокручиваемого element (scrollTop = 0) формула не меняется.
        var offsetRatio = 0;
        if (elRect.height > 0 && (tagType === 'media' || tagType === 'element')) {
            offsetRatio = (y - elRect.top) / elRect.height;
        }

        // ИЗМЕНЕНО (п.3): если rect.height === 0 (элемент не рендерится / нулевой высоты),
        // offsetY и offsetRatio бессмысленны (могут быть отрицательными / NaN). Ставим 0.
        // При прокрутке rect.height === 0 -> offsetInside = offsetY = 0 (или offsetRatio * 0 = 0),
        // прокрутка идёт по rect.top (верх элемента в середину) - для нулевого элемента это и есть его позиция.
        if (elRect.height === 0) {
            offsetY = 0;
            offsetRatio = 0;
        }

        // Сохраняем scrollTop всех предков (снизу вверх, начиная с самого элемента node:
        // если это textarea/element с прокруткой, он первый в списке).
        var ancestors3 = collectScrollableAncestors(node);
        var ancestorsStr3 = serializeScrollTops(ancestors3);

        // Собираем строку параметров: ключ:значение;...
        var params = 'offsetY:' + offsetY
            + ';offsetRatio:' + offsetRatio
            + ';rectHeight:' + elRect.height
            + ';scrollTop:' + scrollTopAtSave
            + ';tag_type:' + tagType
            + ';ancestors:' + ancestorsStr3;
        node.setAttribute(MARKER_PARAMS_ATTR, params);

        node.setAttribute(MARKER_ATTR, 'm' + (++markerCounter));

        // ЛОГ: помечен существующий элемент - указываем его тег (и id/class для конкретики).
        logMarkerPoint('существующий элемент <' + node.tagName + '>'
            + (node.id ? ' id="' + node.id + '"' : '')
            + (node.getAttribute('class') ? ' class="' + node.getAttribute('class') + '"' : ''), null);
        /*  node.getAttribute('class') вместо node.className — чтобы не сломаться на SVG (className там SVGAnimatedString). */

        return node;
    }

    // Сюда управление попасть не должно: node всегда либо текстовый узел (3), либо элемент (1).
    logMarkerPoint(null, 'Ошибка!!! Управление дошло до конца placeMarkerAtScreenCenter без возврата (не должно происходить!!)');
    return null;
}

// Поиск ближайшего слева текстового узла или элемента.
// Идём по previousSibling; если дошли до начала - поднимаемся к родителю и продолжаем поиск слева от него. Так находим ближайший предшествующий узел, который можно пометить (текст или элемент).
// ИЗМЕНЕНО (п.2): при отсутствии левых соседей у cur СНАЧАЛА ищем внутри самого родителя
// (первый дочерний узел типа 3 или 1), и только если в родителе ничего нет - поднимаемся
// к родителю и продолжаем поиск слева от него (как раньше). Это соответствует уточнению:
// "вначале стоит поискать в самом родителе. А уж если и в нем ничего нет, тогда искать слева от него".
function findNearestLeftTextOrElement(node) {
    var cur = node;
    while (cur) {
        // Ищем среди левых соседей
        var sib = cur.previousSibling;
        while (sib) {
            if (sib.nodeType === 3) {
                // Текстовый узел: если пустой - пропускаем, иначе возвращаем.
                if (sib.nodeValue && sib.nodeValue.length > 0) return sib;
            } else if (sib.nodeType === 1) {
                return sib;
            }
            sib = sib.previousSibling;
        }
        // ИЗМЕНЕНО (п.2): левых соседей нет - СНАЧАЛА ищем внутри самого родителя.
        // Родитель = cur.parentNode. Если это элемент, и у него есть первый дочерний
        // узел типа 3 (текст) или 1 (элемент) - возвращаем его ("в самом родителе").
        // Если первый дочерний - не текст/элемент (например, комментарий), пропускаем
        // его и смотрим следующий, пока не найдём подходящий.
        var parent = cur.parentNode;
        if (parent && parent.nodeType === 1 &&
            parent !== document.body && parent !== document.documentElement) {
            var child = parent.firstChild;
            while (child) {
                if (child.nodeType === 3) {
                    if (child.nodeValue && child.nodeValue.length > 0) return child;
                } else if (child.nodeType === 1) {
                    return child;
                }
                child = child.nextSibling;
            }
        }
        // Если в родителе ничего нет - поднимаемся к родителю и продолжаем поиск слева от него
        // (как раньше).
        cur = parent;
        if (!cur || cur === document.body || cur === document.documentElement) {
            // Дошли до верха - искать больше негде
            return null;
        }
    }
    return null;
}

// Поиск ближайшего видимого текстового узла по вертикали.
// Обходим только видимую область (viewport), только непустые текстовые узлы.
// Ранний выход при dist === 0. Порог "разумной близости" - maxDist.
// Возвращает { node, offset } или null.
function findNearestVisibleTextNode(x, y, maxDist) {
    var walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
        null,
        false
    );

    var bestNode = null;
    var bestRect = null;
    var bestDist = Infinity;
    var vw = window.innerWidth;
    var vh = window.innerHeight;

    var n = walker.nextNode();
    while (n) {
        // Пропускаем пустые текстовые узлы
        if (n.nodeValue && n.nodeValue.trim() !== '') {
            // Для текстового узла getClientRects() нет - используем Range.
            var range = document.createRange();
            range.selectNodeContents(n);
            var rects = range.getClientRects();
            if (rects.length > 0) {
                // Ищем минимальное расстояние до y среди rect'ов узла, и проверяем, что хотя бы один rect пересекается с viewport.
                var nodeMinDist = Infinity;
                var nodeBestRect = null;
                var intersectsViewport = false;
                for (var i = 0; i < rects.length; i++) {
                    var r = rects[i];
                    // Пересечение с viewport
                    if (r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh) {
                        intersectsViewport = true;
                    }
                    // Расстояние до y
                    var d;
                    if (y >= r.top && y <= r.bottom) {
                        d = 0;
                    } else if (y < r.top) {
                        d = r.top - y;
                    } else {
                        d = y - r.bottom;
                    }
                    if (d < nodeMinDist) {
                        nodeMinDist = d;
                        nodeBestRect = r;
                    }
                }
                if (intersectsViewport && nodeMinDist < bestDist) {
                    bestDist = nodeMinDist;
                    bestNode = n;
                    bestRect = nodeBestRect;
                    // Ранний выход при расстоянии 0
                    if (bestDist === 0) break;
                }
            }
        }
        n = walker.nextNode();
    }

    // Порог "разумной близости"
    if (!bestNode || bestDist > maxDist) {
        return null;
    }

    // Компромисс: определяем offset через caretPositionFromPoint с y_clamped.
    var yClamped = y;
    if (bestRect) {
        if (yClamped < 1) yClamped = 1;
        if (yClamped > vh - 1) yClamped = vh - 1;
    }
    var offset = 0;
    if (document.caretPositionFromPoint) {
        var pos = document.caretPositionFromPoint(x, yClamped);
        if (pos && pos.offsetNode === bestNode) {
            offset = pos.offset;
        } else {
            // Fallback: если yClamped ближе к концу rect - ставим offset в конец узла, иначе в начало. Это грубо, но для "примерно середины" достаточно.
            if (bestRect && yClamped > (bestRect.top + bestRect.bottom) / 2) {
                offset = bestNode.nodeValue.length;
            } else {
                offset = 0;
            }
        }
    } else if (document.caretRangeFromPoint) {
        var rr = document.caretRangeFromPoint(x, yClamped);
        if (rr && rr.startContainer === bestNode) {
            offset = rr.startOffset;
        } else {
            if (bestRect && yClamped > (bestRect.top + bestRect.bottom) / 2) {
                offset = bestNode.nodeValue.length;
            } else {
                offset = 0;
            }
        }
    } else {
        // Нет caret API - ставим в начало узла.
        offset = 0;
    }

    return { node: bestNode, offset: offset };
}

// Разбор строки параметров маркера (т.к. JSON-атрибут содержит много лишних символов, да и не очень кроссбраузерный его разбор): "offsetY:5;offsetRatio:0.5;...".
// Возвращает объект с числовыми полями и tag_type. Отсутствующие поля - 0 / ''.
function parseMarkerParams(str) {
    var result = { offsetY: 0, offsetRatio: 0, rectHeight: 0, scrollTop: 0, tag_type: '', ancestors: '' };
    if (!str) return result;
    var parts = str.split(';');
    for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].split(':');
        if (kv.length < 2) continue;
        var key = kv[0];
        var val = kv.slice(1).join(':'); // на случай, если в значении есть ':' (для tag_type не нужно, но безопасно)
        if (key === 'tag_type' || key === 'ancestors') {
            result[key] = val;
        } else if (key === 'offsetY' || key === 'offsetRatio' || key === 'rectHeight' || key === 'scrollTop') {
            var num = parseFloat(val);
            result[key] = isNaN(num) ? 0 : num;
        }
    }
    return result;
}

// 2. Прокрутить к маркеру так, чтобы он оказался в середине экрана
function scrollMarkerToCenter(marker) {
    if (!marker || !document.contains(marker)) return false;

    var paramsStr = marker.getAttribute(MARKER_PARAMS_ATTR);
    var params = parseMarkerParams(paramsStr);

    // ДО вычисления rect и прокрутки страницы восстанавливаем scrollTop всех
    // предков маркера (снизу вверх). Это возвращает контейнеры в исходное
    // положение, чтобы rect.top соответствовал моменту постановки закладки.
    // Предки собираются заново (collectScrollableAncestors) — теперь это ВСЕ предки
    // до body/html, без фильтра по scrollTop/overflow, поэтому число стабильно
    // (если DOM не менялся). Если DOM изменился (число предков не совпало) —
    // восстанавливаем "по возможности" (столько, сколько можно; остальные пропускаем).
    var savedTops = parseScrollTops(params.ancestors);
    if (savedTops.length > 0) {
        var ancestors = collectScrollableAncestors(marker);
        var n = Math.min(ancestors.length, savedTops.length);
        for (var i = 0; i < n; i++) {
            if (ancestors[i].scrollTop !== savedTops[i]) {
                ancestors[i].scrollTop = savedTops[i];
            }
        }
        if (ancestors.length !== savedTops.length) {
            logMarkerPoint(undefined, 'число предков изменилось (сохранено ' + savedTops.length + ', найдено ' + ancestors.length + '); восстановили ' + n + ' из ' + savedTops.length);
        }
    }

    var rect = marker.getBoundingClientRect();
    // Если маркер скрыт (display:none у предка) - rect будет нулевым
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
        // проверим, виден ли он вообще
        if (!marker.getClientRects().length) return false;
    }

    // Вычисляем смещение внутри маркера в зависимости от tag_type.
    // Для span-маркера (tag_type:span) смещение не нужно - прокрутка по rect.top.
    // Для input: offsetY от content box (border/padding пересчитываются заново).
    // Для textarea и element: offsetY/offsetRatio от видимого верха (без scrollTop);
    // scrollTop восстанавливается отдельно (marker.scrollTop = params.scrollTop),
    // затем offsetInside = offsetY (или offsetRatio * rect.height) - без scrollTop.
    // Для media - offsetRatio * rect.height.
    var offsetInside = 0;

    if (params.tag_type === 'input') {
        var cs = window.getComputedStyle(marker);
        var borderTop = parseFloat(cs.borderTopWidth) || 0;
        var paddingTop = parseFloat(cs.paddingTop) || 0;
        offsetInside = params.offsetY + borderTop + paddingTop;
    } else if (params.tag_type === 'textarea') {
        // Восстанавливаем внутреннюю прокрутку textarea (если она изменилась),
        // чтобы вернуть ту же строку, которая была в середине при постановке закладки.
        // offsetY для textarea - от видимого верха content box (без scrollTop).
        if (marker.scrollTop !== params.scrollTop) {
            marker.scrollTop = params.scrollTop;
        }
        var cs2 = window.getComputedStyle(marker);
        var borderTop2 = parseFloat(cs2.borderTopWidth) || 0;
        var paddingTop2 = parseFloat(cs2.paddingTop) || 0;
        offsetInside = params.offsetY + borderTop2 + paddingTop2;
    } else if (params.tag_type === 'media') {
        offsetInside = params.offsetRatio * rect.height;
    } else if (params.tag_type === 'element') {
        // Для element - как для textarea. Ведь тоже может иметь прокрутку. Восстанавливаем scrollTop контейнера
        // (если он изменился), чтобы вернуть ту же часть содержимого, которая была в середине
        // при постановке закладки. offsetY/offsetRatio - от видимого верха (без scrollTop),
        // поэтому offsetInside не включает scrollTop (он восстановлен отдельно).
        // Для непрокручиваемого element (scrollTop = 0) это no-op.
        if (marker.scrollTop !== params.scrollTop) {
            marker.scrollTop = params.scrollTop;
        }
        if (rect.height === params.rectHeight) {
            // Размер не изменился - offsetY точнее.
            offsetInside = params.offsetY;
        } else {
            // Размер изменился - используем долю высоты.
            offsetInside = params.offsetRatio * rect.height;
        }
    }
    // tag_type:span или отсутствие параметров - offsetInside = 0

    // Проверяем поддержку 'scrollBehavior' в CSS
    var supportsSmoothScroll = 'scrollBehavior' in document.documentElement.style;

    if (supportsSmoothScroll) {
        window.scrollTo({
            top: window.scrollY + rect.top + offsetInside - (window.innerHeight / 2),
            behavior: 'smooth' // Работает в >=FF36
        });
    } else {
        // Для Firefox 24 - мгновенная прокрутка
        window.scrollTo(0, window.scrollY + rect.top + offsetInside - (window.innerHeight / 2));
    }

    return true;
}




function create_BOOKMARK() {
    // Использование: устанавливаем новый элемент <span> с маркерами-атрибутами (или маркер-атрибут на уже имеющийся элемент разметки) - закладку
    var marker = placeMarkerAtScreenCenter();
}


function scroll_to_BOOKMARK() {
    var marker = document.querySelector('['+ MARKER_ATTR + ']');
// ... позже, например при изменении масштаба, после прокрутки и т.д.:
    scrollMarkerToCenter(marker);
}


// Функция удаляет все элементы с атрибутом marker_attr и склеивает получившиеся текстовые узлы
function removeMarkers(marker_attr) {
    var old = document.querySelectorAll('[' + marker_attr + ']');
    for (var i = 0; i < old.length; i++) {
        var m = old[i];

        // Признак "наш span, можно удалять" - отдельный атрибут MARKER_DELETE_ATTR.
        // У помеченного существующего элемента (ветка 2) атрибута MARKER_DELETE_ATTR нет, поэтому для него выполняется только снятие MARKER_ATTR.
        if (!m.hasAttribute(MARKER_DELETE_ATTR)) {
            // Это - помеченный существующий элемент: снимаем MARKER_ATTR и MARKER_PARAMS_ATTR.
            // MARKER_PARAMS_ATTR тоже нужно снять, иначе на элементе останется "мусорный" атрибут.
            m.removeAttribute(marker_attr);
            m.removeAttribute(MARKER_PARAMS_ATTR);
            continue;
        }

        // ИНАЧЕ: это созданный нами span-маркер (ветка 1 или ветка "нашли текст") - у него ДВА атрибута.
        // Удаляем его и склеиваем текст. Склеиваем обратно ранее разрезанный этим атрибутом текст
        if (m.previousSibling && m.previousSibling.nodeType === 3 &&
            m.nextSibling && m.nextSibling.nodeType === 3) {
            m.previousSibling.appendData(m.nextSibling.nodeValue);
            m.parentNode.removeChild(m.nextSibling);
        }
        m.parentNode.removeChild(m);
    }
    // Опционально: parent.normalize() для склейки всех текстовых узлов. Но, не всегда кроссбраузерно
}


// Единое логирование с префиксом функции. Три режима:
// 1) tag — строка: "точка поставлена на тег <TAG>" (reason игнорируется, передавайте null);
// 2) tag === null: "точка НЕ поставлена: <reason>";
// 3) tag === undefined: информационное сообщение "<reason>" (без "поставлена/НЕ поставлена").
// tag    - имя тега/метка (поставлена), null (не поставлена) или undefined (информация).
// reason - причина для null; текст сообщения для undefined; для строки tag — null.
function logMarkerPoint(tag, reason) {
    var fn = arguments.callee ? (arguments.callee.name || '?') : '?';
    if (tag === undefined) {
        console.log('[' + fn + '] ' + reason);
    } else if (tag) {
        console.log('[' + fn + '] точка поставлена на тег ' + tag);
    } else {
        console.log('[' + fn + '] точка НЕ поставлена' + (reason ? ': ' + reason : ''));
    }
}
