import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBlueprint, syncTrackSegments, TrackHistory } from '../src/model.mjs'
import { trackPath, trackRoadMesh } from '../src/geometry.mjs'
import { moveTrackLineSelection } from '../src/interaction.mjs'
import { SVG_NS, createPassingBranch, deleteTrackGraphWaypoints, escapeXml, exportBlueprint, importTrackLine, insertTrackGraphWaypoint, insertTrackLinePoint, mapTrackLineRoutes, passingBranchView, renderTrackLine, trackLineWaypointRoute, trackLineWaypoints, trackLineWithPoint, validateTrackLine } from '../src/svg.mjs'

const line = {
    format: 'gams.track-line', version: 1, name: 'Outside approach', closed: false,
    points: [{ x: -3, y: 1, heightM: -.2, speedMps: 0 }, { x: 4, y: 2 }],
}

test('loads generic open or closed line overlays in blueprint coordinates', () => {
    assert.deepEqual(importTrackLine(JSON.stringify(line)), line)
    assert.match(renderTrackLine(line), /d="M -3 1 L 4 2"/)
    const closed = { ...line, closed: true, points: [...line.points, { x: 7, y: -4 }] }
    assert.match(renderTrackLine(importTrackLine(JSON.stringify(closed))), /d="M -3 1 L 4 2 L 7 -4 Z"/)
})

test('rejects invalid line formats and coordinates before rendering', () => {
    for (const invalid of [
        { ...line, version: 2 }, { ...line, closed: true },
        ...[{ x: '1', y: 2 }, { x: 100001, y: 0 }, { x: 2, y: 2, speedMps: -1 }, { x: 2, y: 2, heightM: null }]
            .map(point => ({ ...line, points: [line.points[0], point] })),
    ]) assert.throws(() => importTrackLine(JSON.stringify(invalid)))
})

test('edits a line independently, with undo and a round trip through its own format', () => {
    const source = { ...line, closed: true, points: [...line.points, { x: 7, y: -4, heightM: 2, speedMps: 10 }] }
    const road = new TrackHistory()
    const originalRoad = exportBlueprint(road.model)
    const history = new TrackHistory(source, null, validateTrackLine)
    assert.ok(history.commit(insertTrackLinePoint(history.model, 2)))
    assert.deepEqual(history.model.points[3], { x: 2, y: -1.5, heightM: .9, speedMps: 5 })
    const moved = { ...history.model.points[3], x: 3, speedMps: 6 }
    assert.ok(history.commit(trackLineWithPoint(history.model, 3, moved)))
    assert.deepEqual(importTrackLine(JSON.stringify(history.model)).points[3], moved)
    assert.ok(history.undo())
    assert.equal(history.model.points[3].speedMps, 5)
    assert.ok(history.redo())
    assert.equal(history.model.points[3].speedMps, 6)
    assert.strictEqual(insertTrackLinePoint(line, 1), line) // No edge after an open endpoint.
    assert.equal(exportBlueprint(road.model), originalRoad)
})

test('passing branch anchors stay attached to main waypoints through edits', () => {
    const main = { ...line, closed: true, points: [...line.points, { x: 7, y: -4 }] }
    const graph = createPassingBranch(main, 1, 2)
    assert.equal(graph.branches[0].kind, 'pass')
    assert.deepEqual(passingBranchView(graph, graph.branches[0]).points.slice(1, -1), graph.branches[0].points)
    const inserted = insertTrackLinePoint(graph, 0)
    const moved = trackLineWithPoint(inserted, 2, { ...inserted.points[2], x: 5 })
    const reopened = importTrackLine(JSON.stringify(moved))
    assert.equal(passingBranchView(reopened, reopened.branches[0]).points[0].x, 5)
    assert.equal(passingBranchView(reopened, reopened.branches[0]).points.at(-1).x, 7)
    assert.throws(() => validateTrackLine({ ...reopened, points: reopened.points.slice(0, -1) }), /fork and merge/)
})

test('multiple editable branches share anchors without duplicating selectable waypoints', () => {
    const main = { ...line, closed: true, points: [...line.points, { x: 7, y: -4 }] }
    const graph = createPassingBranch(createPassingBranch(main, 0, 2), 0, 2)
    assert.notDeepEqual(graph.branches[0].points, graph.branches[1].points)
    const points = trackLineWaypoints(graph)
    assert.equal(points.length, 9)
    assert.deepEqual(trackLineWaypointRoute(graph, 6), { route: 2, start: 6, index: 0, path: graph.branches[1] })
    const moved = moveTrackLineSelection({ points }, new Set([0, 3, 6]), { x: 1, y: 1 }).points
    const edited = mapTrackLineRoutes(graph, (route, start) => ({
        ...route, points: moved.slice(start, start + route.points.length),
    }))
    for (const [i, branch] of edited.branches.entries()) {
        const path = passingBranchView(edited, branch)
        assert.strictEqual(path.points[0], edited.points[0])
        assert.equal(path.points[1].x, graph.branches[i].points[0].x + 1)
    }
    const history = new TrackHistory(edited, null, validateTrackLine)
    assert.ok(history.commit(deleteTrackGraphWaypoints(edited, new Set([3, 4, 5]))))
    assert.deepEqual(history.model.branches, [edited.branches[1]])
    assert.deepEqual(history.model.points, edited.points)
    assert.ok(history.undo())
    assert.deepEqual(history.model, edited)
    const trimmed = deleteTrackGraphWaypoints(edited, new Set([3, 6]))
    assert.deepEqual(trimmed.branches.map(branch => branch.points.length), [2, 2])
    assert.deepEqual(importTrackLine(JSON.stringify(edited)), edited)
    const shortcut = { ...edited, branches: [{ ...edited.branches[0], kind: 'shortcut' }] }
    assert.deepEqual(importTrackLine(JSON.stringify(shortcut)), shortcut)
    const { branches, ...legacy } = graph
    assert.deepEqual(importTrackLine(JSON.stringify({ ...legacy, branch: branches[0] })).branches, [branches[0]])
})

test('deleting a shared junction requires deleting every attached branch in the same or earlier edit', () => {
    const main = { ...line, closed: true, points: [...line.points, { x: 7, y: -4 }, { x: 0, y: -6 }] }
    const graph = createPassingBranch(createPassingBranch(main, 0, 2), 0, 3)
    assert.equal(deleteTrackGraphWaypoints(graph, new Set([0, 4, 5, 6])), graph)
    const deleted = deleteTrackGraphWaypoints(graph, new Set([0, 4, 5, 6, 7, 8, 9]))
    assert.deepEqual(deleted.points, graph.points.slice(1))
    assert.deepEqual(deleted.branches, [])
    assert.doesNotThrow(() => validateTrackLine(deleted))
})

test('adding a waypoint projects onto either route and interpolates its samples', () => {
    const main = { ...line, closed: true, points: [
        { id: 'fork', x: 0, y: 0, heightM: 0, speedMps: 4 },
        { id: 'merge', x: 10, y: 0, heightM: 2, speedMps: 8 },
        { x: 10, y: -10 },
    ] }
    const graph = { ...main, branches: [{ kind: 'pass', fork: 'fork', merge: 'merge',
        points: [{ x: 5, y: 5, heightM: 0, speedMps: 6 }] }] }
    const onMain = insertTrackGraphWaypoint(graph, { x: 5, y: .25 }, .5)
    assert.equal(onMain.selected, 1)
    assert.deepEqual(onMain.graph.points[1], { x: 5, y: 0, heightM: 1, speedMps: 6 })
    assert.deepEqual(onMain.graph.branches, graph.branches)
    const onBranch = insertTrackGraphWaypoint(graph, { x: 2.5, y: 2.5 }, .5)
    assert.equal(onBranch.selected, 3)
    assert.deepEqual(onBranch.graph.branches[0].points[0], { x: 2.5, y: 2.5, heightM: 0, speedMps: 5 })
    assert.deepEqual(onBranch.graph.points, graph.points)
    assert.equal(insertTrackGraphWaypoint(graph, { x: -5, y: 5 }, .5), null)
})

// Serialization only; actual XML parsing belongs to browser integration tests.
function metadataJson(svg) {
    const encoded = svg.match(/<metadata id="gams-track-blueprint">([^<]*)<\/metadata>/)[1]
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
    return JSON.parse(encoded.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => entities[name]))
}

test('XML escaping handles all five reserved characters and string conversion', () => {
    assert.equal(escapeXml('&<>"\''), '&amp;&lt;&gt;&quot;&apos;')
    assert.equal(escapeXml('&lt;'), '&amp;lt;')
    assert.equal(escapeXml('ordinary Ω 🏁'), 'ordinary Ω 🏁')
    assert.equal(escapeXml(123), '123')
})
test('export emits standalone SVG with dimensions, title, metadata and generated geometry', () => {
    const value = createBlueprint()
    value.name = 'Track Ω 🏁'
    value.points = [{ id: 'a', x: 50, y: 60 }, { id: 'b', x: 130, y: 140 }, { id: 'c', x: 190, y: 70 }]
    value.roads = [{ id: 'road-1', closed: true, pointIds: value.points.map(point => point.id) }]
    syncTrackSegments(value)
    const svg = exportBlueprint(value)
    assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'))
    assert.ok(svg.includes(`<svg xmlns="${SVG_NS}" width=`))
    assert.ok(svg.includes('<title>Track Ω 🏁</title>'))
    assert.ok(svg.includes(`<path d="${trackPath(value)}"`))
    assert.equal((svg.match(/<metadata /g) || []).length, 1)
    assert.ok(svg.endsWith('</svg>\n'))
    assert.deepEqual(metadataJson(svg), value)
    assert.equal(metadataJson(svg).version, 2)
})
function exportFrame(model) {
    const svg = exportBlueprint(model)
    const frame = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number)
    const [x, y, width, height] = frame
    assert.ok(svg.includes(`width="${width}" height="${height}" viewBox=`))
    const origin = x || y ? ` x="${x}" y="${y}"` : ''
    assert.ok(svg.includes(`<rect${origin} width="${width}" height="${height}" fill="#ffffff"/>`))
    assert.doesNotMatch(svg, /origin-marker|viewport-background|document-boundary/)
    assert.deepEqual(metadataJson(svg), model)
    return { x, y, right: x + width, bottom: y + height }
}

function openTrack(points) {
    const model = createBlueprint()
    model.viewport = { width: 300, height: 200 }
    model.points = points.map(([x, y], i) => ({ id: String(i), x, y }))
    model.roads = [{ id: 'road-1', closed: false, pointIds: model.points.map(point => point.id) }]
    return syncTrackSegments(model)
}

test('export centers a signed route instead of including the unused positive canvas', () => {
    const model = openTrack([[-150, -100], [50, 100]])
    model.segments[0].shape = 'straight'
    const { x, y, right, bottom } = exportFrame(model)
    assert.equal((x + right) / 2, -50)
    assert.equal((y + bottom) / 2, 0)
    assert.ok(x < -166 && right > 66 && y < -116 && bottom > 116)
    assert.ok(right < 100 && bottom < 150)
})

test('export frames the signed centerline without shifting or mutating metadata', () => {
    const model = openTrack([[-40.25, -12.25], [320.25, 197.25]])
    model.segments[0].shape = 'straight'
    model.rendering.mode = 'centerline'
    model.rendering.roadWidth = 200
    model.annotations.push({ worldOrigin: [0, 0] })
    const before = structuredClone(model)
    assert.deepEqual(exportFrame(model), { x: -59, y: -31, right: 339, bottom: 216 })
    assert.match(exportBlueprint(model), /d="M -40.25 -12.25 L 320.25 197.25"/)
    assert.deepEqual(model, before)
})

test('export includes manual curve controls and the outline around a uniform assigned width', () => {
    const model = openTrack([[50, 90], [250, 90]])
    model.segments[0].handles = { start: { x: -100, y: -190 }, end: { x: 100, y: 250 } }
    model.styles.push({ id: 'wide', name: 'Wide', roadColor: '#123456', roadWidth: 100 })
    model.segments[0].styleId = 'wide'
    Object.assign(model.rendering, { edgeWidth: 10, outlineWidth: 5 })
    const frame = exportFrame(model)
    assert.ok(frame.x <= -50 - 65 && frame.y <= -100 - 65)
    assert.ok(frame.right >= 350 + 65 && frame.bottom >= 340 + 65)
})

test('export includes painted tapered edges when authored straight points are inside the frame', () => {
    const model = openTrack([[10, 5], [150, 5], [220, 100]])
    model.styles.push({ id: 'wide', name: 'Wide', roadColor: '#123456', roadWidth: 200 })
    model.segments[0].styleId = 'wide'
    model.segments.forEach(segment => { segment.shape = 'straight' })
    Object.assign(model.rendering, { edgeWidth: 25, outlineWidth: 15 })
    const frame = exportFrame(model)
    assert.ok(frame.x <= 10 - 140 && frame.y <= 5 - 140) // Rounded cap and parallel edge.
    for (const { samples } of trackRoadMesh(model)) for (const sample of samples) {
        const radius = sample.width / 2 + 40
        const dx = Math.abs(sample.normal.x * radius), dy = Math.abs(sample.normal.y * radius)
        assert.ok(frame.x <= sample.x - dx && frame.y <= sample.y - dy)
        assert.ok(frame.right >= sample.x + dx && frame.bottom >= sample.y + dy)
    }
})

test('export preserves extensions and annotations without embedding their markup', () => {
    const value = createBlueprint()
    const attack = '</metadata><script>alert("x")</script><svg onload=\'alert(1)\'>&lt;'
    value.name = attack
    value.extension = { payload: attack, nested: [1, true, null, 'Ω'] }
    value.settings.extension = { data: attack }
    value.viewport.units = 'm'
    value.points = [{ id: attack, x: 1, y: 2, extension: { text: attack } }]
    value.roads = [{ id: 'road-1', closed: false, pointIds: [attack] }]
    value.annotations = [{ text: attack }]
    value.finishPointId = attack
    const before = structuredClone(value)
    syncTrackSegments(value)
    const svg = exportBlueprint(value)
    assert.doesNotMatch(svg, /<script|<svg onload|<\/metadata><script/)
    assert.equal((svg.match(/<svg /g) || []).length, 1)
    assert.deepEqual(metadataJson(svg), before)
    assert.deepEqual(value, before)
})
test('export geometry covers empty, single, open straight and closed curved tracks', () => {
    const value = createBlueprint()
    assert.match(exportBlueprint(value), /<path d="" /)
    value.points = [{ id: 'a', x: 10, y: 20 }]
    value.roads = [{ id: 'road-1', closed: false, pointIds: ['a'] }]
    value.finishPointId = 'a'
    assert.match(exportBlueprint(value), /<path d="M 10 20" /)
    value.points.push({ id: 'b', x: 30, y: 40 }, { id: 'c', x: 50, y: 20 })
    value.roads[0].pointIds.push('b', 'c')
    syncTrackSegments(value)
    value.segments.forEach(segment => { segment.shape = 'straight' })
    assert.match(exportBlueprint(value), /<path d="M 10 20 L 30 40 L 50 20" /)
    value.roads[0].closed = true
    syncTrackSegments(value)
    value.segments.forEach(segment => { segment.shape = 'curve' })
    assert.ok(exportBlueprint(value).includes(`<path d="${trackPath(value)}"`))
    assert.match(trackPath(value), / C .* Z$/)
})
test('export validates before interpolating dimensions, coordinates or metadata', () => {
    for (const mutate of [
        value => { value.viewport.width = '100" onload="alert(1)' },
        value => {
            value.points = [{ id: 'p', x: '0"/><script/>', y: 0 }]
            value.roads = [{ id: 'road-1', closed: false, pointIds: ['p'] }]
        },
        value => {
            value.points = [{ id: 'p', x: 0, y: 0 }]
            value.roads = [{ id: 'road-1', closed: 'false', pointIds: ['p'] }]
        },
        value => { value.version = 999 },
    ]) {
        const value = createBlueprint()
        mutate(value)
        assert.throws(() => exportBlueprint(value), /Invalid blueprint:/)
    }
})

test('export escapes XML-forbidden characters in metadata without changing the model', () => {
    const model = createBlueprint()
    model.name = 'NUL\0 and \uffff and lone \ud800 and 🏁'
    const svg = exportBlueprint(model)
    assert.equal(/[\u0000\uffff]/u.test(svg), false)
    assert.match(svg, /\\u0000/)
    assert.match(svg, /\\uffff/)
    assert.match(svg, /\\ud800/)
    assert.match(svg, /\\ud83c\\udfc1/)
})

test('export refuses a file larger than the importer can reopen', () => {
    const model = createBlueprint()
    model.extension = 'a'.repeat(8 * 1024 * 1024)
    assert.throws(() => exportBlueprint(model), /8 MiB/)
})
