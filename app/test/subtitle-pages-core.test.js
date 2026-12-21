const assert = require('node:assert/strict')
const test = require('node:test')
const { parseJson3, mergeWords, buildPages, pageAt } = require('../src/preload/util/subtitle-pages-core')

const words = (n, step = 400, start = 0) => Array.from({ length: n }, (_, i) => ({ t: start + i * step, e: start + i * step, s: 'word' + i }))

test('parseJson3 reads word times and skips newline segments', () => {
    const w = parseJson3({ events: [
        { tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: 'Hello' }, { utf8: ' big', tOffsetMs: 500 }, { utf8: ' world', tOffsetMs: 900 }] },
        { tStartMs: 4000, dDurationMs: 100, aAppend: 1, segs: [{ utf8: '\n' }] },
        { tStartMs: 5000, dDurationMs: 2000, segs: [{ utf8: 'two words' }] }
    ] })
    assert.deepEqual(w.map((x) => [x.s, x.t]), [['Hello', 1000], ['big', 1500], ['world', 1900], ['two', 5000], ['words', 5000]])
})

test('parseJson3 tolerates garbage', () => {
    assert.deepEqual(parseJson3(null), [])
    assert.deepEqual(parseJson3({ events: [{ tStartMs: 1 }, { segs: 5 }] }), [])
})

for (const size of [1, 2, 3, 4]) {
    test(`pages of ${size} lines never exceed the size and fit the line width`, () => {
        const pages = buildPages(words(80), 20, size)
        assert.ok(pages.length > 1)
        for (const p of pages) {
            assert.ok(p.lines.length >= 1 && p.lines.length <= size)
            for (const l of p.lines) assert.ok(l.length <= 20, l)
        }
    })
}

test('every word ends up on exactly one page, in order', () => {
    const w = words(57)
    const pages = buildPages(w, 18, 3)
    assert.equal(pages.flatMap((p) => p.lines).join(' '), w.map((x) => x.s).join(' '))
})

test('a long pause starts a new page and a short last page shows fewer lines', () => {
    const w = [...words(3), ...words(2, 400, 20000)]
    const pages = buildPages(w, 40, 3)
    assert.equal(pages.length, 2)
    assert.equal(pages[0].lines.length, 1)
    assert.equal(pages[1].lines.length, 1)
})

test('pageAt shows a page from its first word until its last word is done, never two at once', () => {
    const pages = buildPages(words(40, 500), 16, 2)
    assert.equal(pageAt(pages, -1), null)
    for (let ms = 0; ms < 21000; ms += 50) {
        const p = pageAt(pages, ms)
        if (p) assert.ok(ms >= p.start && ms < p.end)
    }
    assert.equal(pageAt(pages, pages[0].start).lines.join(), pages[0].lines.join())
    assert.equal(pageAt(pages, pages[pages.length - 1].end + 5), null)
    for (let i = 0; i < pages.length - 1; i++) assert.ok(pages[i].end <= pages[i + 1].start)
})

test('a page comes a little before its first word and stays long enough to be read', () => {
    const w = [{ t: 5000, e: 5000, s: 'hello' }, { t: 5300, e: 5300, s: 'there' }, { t: 12000, e: 12000, s: 'again' }]
    const pages = buildPages(w, 40, 2, 3000)
    assert.equal(pages.length, 2)
    assert.equal(pages[0].start, 4900) // 100 ms lead
    assert.ok(pages[0].end >= 5000 + 1800) // read time, even for two short words
    assert.equal(pageAt(pages, 4950).lines[0], 'hello there')
})

test('the lead never cuts into the previous page', () => {
    const pages = buildPages(words(40, 300), 16, 2)
    for (let i = 0; i < pages.length - 1; i++) assert.ok(pages[i].end <= pages[i + 1].start)
})

const w3 = (list) => list.map(([t, s]) => ({ t, e: t, s }))

test('data loaded again for the same track replaces the old words (no doubled sentences)', () => {
    const first = w3([[0, 'a'], [1000, 'b'], [2000, 'c'], [30000, 'x']])
    const again = w3([[500, 'a'], [1500, 'b'], [2500, 'c'], [30500, 'x']]) // same text, slightly different times
    assert.deepEqual(mergeWords(first, again).map((w) => w.t), [500, 1500, 2500, 30500])
})

test('parts that cover other times are kept', () => {
    const first = w3([[0, 'a'], [1000, 'b']])
    const next = w3([[5000, 'c'], [6000, 'd']])
    assert.deepEqual(mergeWords(first, next).map((w) => w.s), ['a', 'b', 'c', 'd'])
    assert.deepEqual(mergeWords(first, []).map((w) => w.s), ['a', 'b'])
})

test('a part inside the old range only replaces that range', () => {
    const first = w3([[0, 'a'], [5000, 'b'], [10000, 'c'], [20000, 'd']])
    const part = w3([[4000, 'b2'], [11000, 'c2']])
    assert.deepEqual(mergeWords(first, part).map((w) => w.s), ['a', 'b2', 'c2', 'd'])
})
