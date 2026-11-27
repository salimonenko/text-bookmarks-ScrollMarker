var MARKER_ATTR = 'data-scroll-marker';
var MARKER_DELETE_ATTR = 'data-scroll-marker-to_delete';
var markerCounter = 0;

// 1. Найти точку примерно в середине экрана и вставить туда маркер
function placeMarkerAtScreenCenter() {
    var x = window.innerWidth / 2;
    var y = window.innerHeight / 2;

    // Перед всей логикой убираем старые маркеры.
    // Если на странице уже есть элемент (или пустой span) с MARKER_ATTR - снимаем атрибут у существующего элемента или удаляем созданный нами span.
    // Это гарантирует, что дальнейшие проверки (2c) не сработают на "старом" маркере, и что в DOM не останется двух маркеров одновременно.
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
        console.log('В функции ' + arguments.callee.name + '()' + ' не получилось обнаружить ни текстовый узел, ни элемент в середине экрана. Поэтому обратная прокрутка с использованием вставки вспомогательного элемента "' + MARKER_ATTR + '" НЕ сработала.');
        return null;
    }

    // ИСПРАВЛЕНИЕ 1: если точка попала на "неподходящий" узел (комментарий, CDATA и т.п.), ищем ближайший слева текстовый узел или элемент и ставим точку там - как можно ближе к исходному node. Для этого поднимаемся по previousSibling, а если их нет -
    // идём вверх к родителю и продолжаем поиск слева.
    if (node.nodeType !== 3 && node.nodeType !== 1) {
        var origType = node.nodeType;
        node = findNearestLeftTextOrElement(node);
        if (!node) {
            console.log('В функции ' + arguments.callee.name + '()' + ': точка попала на узел типа ' + origType + ', а слева не нашлось ни текста, ни элемента. Пометка "' + MARKER_ATTR + '" не выполнена. Прокрутка работать НЕ будет');
            return null;
        }
        // Если нашли элемент - offset не нужен; если текст - ставим offset в конец, чтобы точка была максимально близко к исходному узлу (справа от найденного текста).
        if (node.nodeType === 3) {
            offset = node.nodeValue.length;
        } else {
            offset = 0;
        }
    }

    if (node.nodeType === 3) {
        // --- ВЕТКА 1: текстовый узел ---
        // Создаём незаметный маркер
        var marker = document.createElement('span');
        marker.setAttribute(MARKER_ATTR, 'm' + (++markerCounter));
        // Второй, дополнительный атрибут, который однозначно говорит, что этот span создан нами и его можно удалять из DOM.
        marker.setAttribute(MARKER_DELETE_ATTR, '1');
        marker.style.cssText = 'display:inline;width:0;height:0;padding:0;margin:0;border:0;overflow:hidden; white-space: nowrap';
        marker.appendChild(document.createTextNode('\u200B')); // zero-width space, чтобы маркер имел позицию
/* это - непечатаемый (невидимый) символ Unicode с нулевой шириной. В исходном коде может показываться в виде пробела (пустой строки). В Notepad++ не показывается. Его основное назначение - служить точкой потенциального переноса строки, но сам он не отображается на экране и не имеет видимого глифа. В редакторах кода и инструментах разработчика браузера он чаще всего просто игнорируется или выглядит как пустое место, которое невозможно отличить от обычного пробела или его отсутствия
*/

        // Разрезаем текстовый узел в найденной точке и вставляем маркер между частями
        var after = node.splitText(offset);
        node.parentNode.insertBefore(marker, after);

        return marker;
    }

    if (node.nodeType === 1) {
        // --- ВЕТКА 2: элемент ---
        // Помечаем сам элемент атрибутом MARKER_ATTR. Это не создаёт "мусорный" узел,
        // не разрезает текст и переживает нормализацию разметки лучше, чем вставленный span.
        // Но перед пометкой выполняем проверки, чтобы не пометить неподходящий элемент.

        // 2a. Не помечаем body/html, иначе прокрутка всегда будет к верху страницы.
        if (node === document.body || node === document.documentElement) {
            console.log('В функции ' + arguments.callee.name + '()' + ': точка попала на body/html. Пометка "' + MARKER_ATTR + '" не выполнена. Прокрутка не получится.');
            return null;
        }

        // 2b. Не помечаем слишком большой элемент: getBoundingClientRect() вернёт его верх, а не ту точку, куда попал курсор. Для больших контейнеров точность прокрутки будет низкой, поэтому отказываемся от пометки.
        var elRect = node.getBoundingClientRect();
        var maxAllowedHeight = window.innerHeight / 4; // порог: четверть экрана
        if (elRect.height > maxAllowedHeight) {
            // Ищем ближайший видимый текстовый узел в пределах 10% высоты экрана от y. Если нашли - ставим маркер в текст (как в ветке 1), а не помечаем большой контейнер.
            var found = findNearestVisibleTextNode(x, y, window.innerHeight * 0.1);
            if (!found) {
                console.log('В функции ' + arguments.callee.name + '()' + ': точка попала на слишком большой элемент (height=' + elRect.height + ' > ' + maxAllowedHeight + '), а в видимой области не нашлось текста в пределах 10% высоты экрана от y. Пометка "' + MARKER_ATTR + '" не выполнена. Прокрутка не получится.');
                return null;
            }
            // Найден текстовый узел и offset - создаём span-маркер (как в ветке 1).
            var marker2 = document.createElement('span');
            marker2.setAttribute(MARKER_ATTR, 'm' + (++markerCounter));
            // НОВОЕ: второй атрибут - признак "наш span, можно удалять".
            marker2.setAttribute(MARKER_DELETE_ATTR, '1');
            marker2.style.cssText = 'display:inline;width:0;height:0;padding:0;margin:0;border:0;overflow:hidden; white-space: nowrap';
            marker2.appendChild(document.createTextNode('\u200B')); // zero-width space, чтобы маркер имел позицию
            // found.node - текстовый узел; found.offset - позиция внутри него.
            var after2 = found.node.splitText(found.offset);
            found.node.parentNode.insertBefore(marker2, after2);
            return marker2;
        }

        // 2c. Проверка на уже существующий MARKER_ATTR больше не нужна:
        // в начале функции мы вызвали removeMarkers(), которая сняла атрибут у существующего элемента или удалила созданный span-маркер.

        // 2d. Помечаем элемент. Второй атрибут MARKER_DELETE_ATTR на элемент НЕ ставим: он признак только для созданного span-маркера.
        node.setAttribute(MARKER_ATTR, 'm' + (++markerCounter));
        return node;
    }

    // Сюда управление попасть не должно: после исправления 1 node всегда либо текстовый узел (3), либо элемент (1).
    return null;
}

// Поиск ближайшего слева текстового узла или элемента.
// Идём по previousSibling; если дошли до начала - поднимаемся к родителю и продолжаем поиск слева от него. Так находим ближайший предшествующий узел, который можно пометить (текст или элемент).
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
        // Левых соседей нет - поднимаемся к родителю
        cur = cur.parentNode;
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

// 2. Прокрутить к маркеру так, чтобы он оказался в середине экрана
function scrollMarkerToCenter(marker) {
    if (!marker || !document.contains(marker)) return false;

    var rect = marker.getBoundingClientRect();
    // Если маркер скрыт (display:none у предка) - rect будет нулевым
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
        // проверим, виден ли он вообще
        if (!marker.getClientRects().length) return false;
    }

    // Проверяем поддержку 'scrollBehavior' в CSS
    var supportsSmoothScroll = 'scrollBehavior' in document.documentElement.style;

    if (supportsSmoothScroll) {
        window.scrollTo({
            top: window.scrollY + rect.top - (window.innerHeight / 2),
            behavior: 'smooth' // Работает в >=FF36
        });
    } else {
        // Для Firefox 24 - мгновенная прокрутка
        window.scrollTo(0, window.scrollY + rect.top - (window.innerHeight / 2));
    }

    return true;
}




function F() {
    // Использование: устанавливаем элемент <span> - закладку
    var marker = placeMarkerAtScreenCenter();
}


function F1() {
    var marker = document.querySelector('['+ MARKER_ATTR + ']');
// ... позже, например при изменении масштаба, после прокрутки и т.д.:
    scrollMarkerToCenter(marker);
//    removeMarkers(MARKER_ATTR)
}


// Функция удаляет все элементы с атрибутом marker_attr и склеивает получившиеся текстовые узлы
function removeMarkers(marker_attr) {
    var old = document.querySelectorAll('[' + marker_attr + ']');
    for (var i = 0; i < old.length; i++) {
        var m = old[i];

        // Признак "наш span, можно удалять" - отдельный атрибут MARKER_DELETE_ATTR.
        // У помеченного существующего элемента (ветка 2) атрибута MARKER_DELETE_ATTR нет, поэтому для него выполняется только снятие MARKER_ATTR.
        if (!m.hasAttribute(MARKER_DELETE_ATTR)) {
            // Это - помеченный существующий элемент: просто снимаем атрибут.
            m.removeAttribute(marker_attr);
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