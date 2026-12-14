import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import * as model from '../src/model.mjs'
import * as geometry from '../src/geometry.mjs'
import * as interaction from '../src/interaction.mjs'
import * as svg from '../src/svg.mjs'
const { renderFinishLine } = svg
const lineFixture = { format: 'gams.track-line', version: 1, name: 'Initial line', closed: false,
    points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }
const checkpointsFixture = [{ x: 5, y: 6, heightM: .4, radius: 25 }]
const files = new Map()
// The fixture substitutes only the browser XML parser and GAMS filesystem.
class BlueprintFixtureParser {
    parseFromString(source) {
        const textContent = source.match(/<metadata id="gams-track-blueprint">([^<]+)<\/metadata>/)[1].replaceAll('&quot;', '"')
        return { querySelector() { return null }, documentElement: { localName: 'svg', namespaceURI: svg.SVG_NS,
            children: [{ localName: 'metadata', namespaceURI: svg.SVG_NS, id: 'gams-track-blueprint', textContent }] } }
    }
}

let ViewTrack
class ToolbarElement extends EventTarget {
    dataset = {}
    children = []
    classList = { add() {} }
    append(child) { this.children.push(child) }
    setAttribute() {}
}
const source = readFileSync(new URL('../src/views/view-track.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export class ViewTrack', 'class ViewTrack')
vm.runInNewContext(source, {
    ...model, ...geometry, ...interaction, ...svg, structuredClone, crypto,
    importBlueprint: text => svg.importBlueprint(text, BlueprintFixtureParser),
    unwrap: value => value,
    runtime: { invoke(method, path, text) {
        if (method === 'fs/fs::write-text') return files.set(path, text)
        assert.equal(method, 'fs/fs::read-text')
        assert.ok(files.has(path), 'unexpected read of ' + path)
        return files.get(path)
    } },
    HTMLElement: class {}, customElements: { define: (tag, constructor) => { if (tag === 'view-track') ViewTrack = constructor } },
    document: { createElement: () => new ToolbarElement() },
})

function editor() {
    const value = model.createBlueprint()
    value.settings.snap = false
    value.points = [{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 500, y: 100 }, { id: 'c', x: 500, y: 500 }]
    value.roads.push({ id: 'road-1', closed: false, pointIds: value.points.map(point => point.id) })
    model.syncTrackSegments(value)
    const view = Object.create(ViewTrack.prototype)
    Object.assign(view, {
        history: new model.TrackHistory(value, { path: '', saved: JSON.stringify(value) }, svg.validateTrackDocument),
        lineSelection: new Set(), cpSelected: -1,
        selected: new Set(), selectedSegment: null, selectedStyle: null, drag: null, busy: false, preview: false,
        tool: 'select', spacePressed: false, renders: 0, styleWidth: { value: '24' },
        render() { this.renders++ }, screenScale() { return 1 },
        canvasPoint(event) { return { x: event.clientX, y: event.clientY } },
    })
    let captured = null
    view.svg = {
        focus() {}, setPointerCapture(id) { captured = id },
        hasPointerCapture(id) { return captured === id }, releasePointerCapture() { captured = null },
    }
    return view
}
function pointer(x, y, attributes = {}, extra = {}) {
    return { button: 0, pointerId: 1, clientX: x, clientY: y, shiftKey: false,
        preventDefault() {}, target: { getAttribute(name) { return attributes[name] ?? null } }, ...extra }
}

test('one SVG opens and saves roads, lines and checkpoints from the CP tab', async () => {
    const view = editor()
    Object.assign(view, {
        themePicker: {}, resizeObserver: { observe() {} }, updateControls() {}, setAttribute() {},
        choose() { assert.fail('startup and saving must not show a file chooser') },
    })
    const path = 'tracks/blueprint.svg'
    const original = { ...view.history.model, drivingGraph: lineFixture, checkpoints: checkpointsFixture }
    files.set(path, svg.exportBlueprint(original))
    await view.initializeThemes(path, new AbortController().signal)
    assert.equal(view.path, path)
    assert.deepEqual(view.activeCheckpoints, checkpointsFixture)
    assert.deepEqual(view.activeGraph, lineFixture)
    view.mode = 'lines'
    view.commitGraph({ ...view.activeGraph, name: 'Edited line' })
    view.mode = 'cp'
    view.commitCheckpoints([{ ...checkpointsFixture[0], radius: 30 }])
    await view.save()
    const saved = svg.importBlueprint(files.get(path), BlueprintFixtureParser)
    assert.equal(saved.checkpoints[0].radius, 30)
    assert.deepEqual(saved.drivingGraph, { ...lineFixture, name: 'Edited line' })
    assert.deepEqual(saved.points, original.points)
    const artwork = blueprint => svg.exportBlueprint(blueprint).split('<g id="track-artwork">')[1]
    assert.equal(artwork(original), artwork(saved))
})

test('add waypoint tool inserts on a driving line and uses line undo', () => {
    const view = editor()
    const line = { ...lineFixture, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] }
    view.commitGraph(line)
    Object.assign(view, { mode: 'lines', lineTool: 'select' })
    const road = view.history.model
    assert.equal(view.setTool('draw'), true)
    view.pointerDown(pointer(10, 4))
    assert.equal(view.activeGraph.points.length, 3)
    assert.equal(view.activeGraph.points[1].x, 10)
    assert.equal(view.activeGraph.points[1].y, 0)
    assert.equal(view.linePoint, 1)
    view.undo()
    assert.deepEqual(view.activeGraph, line)
    assert.equal(view.history.model, road)
})

test('draws, moves, reorders and deletes checkpoint circles without editing the road', () => {
    const view = editor()
    Object.assign(view, { mode: 'cp', cpTool: 'draw', cpSelected: -1 })
    const road = view.history.model
    view.pointerDown(pointer(100, 100))
    view.pointerMove(pointer(130, 140))
    view.pointerUp(pointer(130, 140))
    const first = view.activeCheckpoints[0]
    assert.equal(first.radius, 50)
    assert.equal(first.x, 100)
    view.pointerDown(pointer(180, 100))
    view.pointerUp(pointer(190, 100))
    assert.equal(view.activeCheckpoints.length, 2)
    view.reorderCheckpoint(-1)
    assert.deepEqual(view.activeCheckpoints[1], first)
    view.setTool('select')
    view.pointerDown(pointer(100, 100, { 'data-cp': '1' }))
    view.pointerUp(pointer(110, 115))
    assert.equal(view.activeCheckpoints[1].x, 110)
    assert.equal(view.activeCheckpoints[1].radius, 50)
    view.deleteSelected()
    assert.equal(view.activeCheckpoints.length, 1)
    view.undo()
    assert.equal(view.activeCheckpoints.length, 2)
    assert.deepEqual(view.history.model.points, road.points)
})

test('new checkpoints insert after the selected one and otherwise append', () => {
    const view = editor()
    Object.assign(view, { mode: 'cp', cpTool: 'select', cpSelected: -1 })
    view.commitCheckpoints([10, 20, 30, 50].map(x => ({ x, y: 0, heightM: x === 30 ? 2 : 0, radius: 4 })))
    view.pointerDown(pointer(30, 0, { 'data-cp': '2' }))
    view.pointerUp(pointer(30, 0))
    view.setTool('draw')
    view.pointerDown(pointer(40, 0))
    view.pointerUp(pointer(40, 0))
    assert.equal(view.activeCheckpoints.map(cp => cp.x).join(','), '10,20,30,40,50')
    assert.equal(view.cpSelected, 3)
    assert.equal(view.activeCheckpoints[3].heightM, 2)
    view.clearSelection()
    view.pointerDown(pointer(60, 0))
    view.pointerUp(pointer(60, 0))
    assert.equal(view.activeCheckpoints.map(cp => cp.x).join(','), '10,20,30,40,50,60')
})

test('clicking the finish flag moves the rendered marker and is undoable', async () => {
    const view = editor()
    Object.assign(view, {
        abort: new AbortController(), controls: [], parentElement: new ToolbarElement(),
        updateControls() {}, render() { this.finishMarker = renderFinishLine(this.history.model) },
    })
    view.mountControls()
    const flag = view.controls[0].children.flatMap(group => group.children)
        .find(button => button.dataset.action === 'setSelectedFinish')
    const before = structuredClone(view.history.model)
    view.selected.add('b')
    flag.dispatchEvent(new Event('click'))
    await Promise.resolve()
    assert.deepEqual(view.history.model, { ...before, finishPointId: 'b' })
    assert.match(view.finishMarker, /translate\(500 100\)/)
    view.deleteSelected()
    assert.equal(view.history.model.finishPointId, 'c')
    view.undo()
    assert.equal(view.history.model.finishPointId, 'b')
    view.undo()
    assert.deepEqual(view.history.model, before)
})

test('Select clicks a road segment without adding points or entering history', () => {
    const view = editor()
    const before = structuredClone(view.history.model)
    const midpoint = geometry.segmentPoint(geometry.trackSegments(before)[0], 0.5)
    view.pointerDown(pointer(midpoint.x, midpoint.y))
    assert.equal(view.selectedSegment, before.segments[0].id)
    assert.equal(view.selected.size, 0)
    assert.equal(view.drag, null)
    assert.deepEqual(view.history.model, before)
    assert.equal(view.history.past.length, 0)
})

test('a handle drag commits once on release; cancel restores geometry and segment selection', () => {
    const view = editor()
    const before = structuredClone(view.history.model)
    view.selectedSegment = before.segments[0].id
    const control = geometry.trackSegments(before)[0].c
    view.pointerDown(pointer(control.x, control.y, { 'data-handle': 'start' }))
    view.pointerMove(pointer(200, 250))
    view.pointerMove(pointer(220, 270))
    assert.deepEqual(view.history.model, before)
    assert.equal(view.history.past.length, 0)
    assert.deepEqual(geometry.trackSegments(view.drag.draft)[0].c, { x: 220, y: 270 })
    view.pointerUp(pointer(220, 270))
    assert.equal(view.history.past.length, 1)
    assert.equal(view.drag, null)
    view.undo()
    assert.deepEqual(view.history.model, before)
    view.pointerDown(pointer(control.x, control.y, { 'data-handle': 'start' }))
    view.pointerMove(pointer(220, 270))
    view.pointerCancel(pointer(220, 270))
    assert.deepEqual(view.history.model, before)
    assert.equal(view.selectedSegment, before.segments[0].id)
    assert.equal(view.drag, null)
})

test('clicking a handle without moving is not an edit', () => {
    const view = editor()
    view.selectedSegment = view.history.model.segments[0].id
    const c = geometry.trackSegments(view.history.model)[0].c
    view.pointerDown(pointer(c.x, c.y, { 'data-handle': 'start' }))
    view.pointerUp(pointer(c.x, c.y))
    assert.equal(view.history.past.length, 0)
    assert.equal(view.history.model.segments[0].handles, null)
})

test('inspector shape changes and handle reset share undo history', () => {
    const view = editor()
    const id = view.history.model.segments[0].id
    view.history.commit(interaction.moveTrackHandle(view.history.model, id, 'start', { x: 200, y: 250 }))
    view.selectedSegment = id
    view.segmentShape = { value: 'straight' }
    view.changeSegment(false)
    assert.equal(view.history.model.segments[0].shape, 'straight')
    view.segmentShape.value = 'curve'
    view.changeSegment(false)
    view.changeSegment(true)
    assert.equal(view.history.model.segments[0].handles, null)
    view.undo()
    assert.notEqual(view.history.model.segments[0].handles, null)
})

test('preview and busy operations prevent canvas and inspector edits', () => {
    for (const state of ['preview', 'busy']) {
        const view = editor()
        const before = structuredClone(view.history.model)
        view.selectedSegment = before.segments[0].id
        view.segmentShape = { value: 'straight' }
        view[state] = true
        view.changeSegment(false)
        view.changeHandle({})
        view.pointerDown(pointer(200, 200, { 'data-handle': 'start' }))
        assert.deepEqual(view.history.model, before)
        assert.equal(view.drag, null)
    }
})

test('Add point splits a straight segment without turning it into curves', () => {
    const view = editor()
    const id = view.history.model.segments[0].id
    view.history.commit(interaction.editTrackSegment(view.history.model, id, 'straight'))
    view.tool = 'draw'
    view.pointerDown(pointer(300, 100))
    assert.equal(view.history.model.points.length, 4)
    assert.deepEqual(view.history.model.segments.slice(0, 2).map(segment => segment.shape), ['straight', 'straight'])
    assert.deepEqual(model.validateBlueprint(view.history.model), view.history.model)
})

test('Add point inserts in a negative segment and extends a signed open endpoint', () => {
    const view = editor()
    const value = view.history.model
    value.points.forEach(point => { point.x -= 600; point.y -= 210 })
    value.segments[0].shape = 'straight'
    value.settings.snap = true
    view.tool = 'draw'
    view.pointerDown(pointer(-290, -110))
    const inserted = view.history.model.points[1]
    assert.deepEqual({ ...inserted }, { id: inserted.id, x: -280, y: -120 })
    assert.deepEqual(view.history.model.roads[0].pointIds, ['a', inserted.id, 'b', 'c'])
    view.selected = new Set(['a'])
    view.pointerDown(pointer(-660, -300))
    const added = view.history.model.points[0]
    assert.deepEqual({ ...added }, { id: added.id, x: -640, y: -280 })
    assert.deepEqual(view.history.model.roads[0].pointIds, [added.id, 'a', inserted.id, 'b', 'c'])
    assert.deepEqual(model.validateBlueprint(view.history.model), view.history.model)
})

test('Add point does not place points outside the schema coordinate limits', () => {
    const view = editor()
    view.tool = 'draw'
    view.pointerDown(pointer(-100001, 50))
    assert.equal(view.history.past.length, 0)
})

test('segment style inspector assigns and resets, including in preview', () => {
    const view = editor()
    view.history.model.styles.push({ id: 'asphalt', name: 'Asphalt', roadColor: '#AbCdEf', roadWidth: 24 })
    view.selectedSegment = view.history.model.segments[0].id
    view.segmentStyle = { value: 'asphalt' }
    view.changeSegmentStyle()
    assert.equal(view.history.model.segments[0].styleId, 'asphalt')
    view.preview = true
    view.segmentStyle.value = ''
    view.changeSegmentStyle()
    assert.equal(view.history.model.segments[0].styleId, null)
    view.undo()
    assert.equal(view.history.model.segments[0].styleId, 'asphalt')
    view.busy = true
    view.changeSegmentStyle()
    assert.equal(view.history.model.segments[0].styleId, 'asphalt')
})

test('style table edits shared definitions and rejects invalid input atomically', () => {
    const view = editor()
    view.history.model.styles.push({ id: 'asphalt', name: 'Asphalt', roadColor: '#123456', roadWidth: 24 })
    let reports = 0
    const name = { value: 'Dirt', setCustomValidity() {}, reportValidity() { reports++ } }
    const color = { value: '#aa3300', setCustomValidity() {}, reportValidity() { reports++ } }
    view.selectedStyle = 'asphalt'
    view.styleName = name
    view.styleColor = color
    view.changeStyle(name)
    assert.equal(view.history.model.styles[0].name, 'Dirt')
    assert.equal(view.history.model.styles[0].roadColor, '#aa3300')
    color.value = 'red'
    view.changeStyle(color)
    assert.equal(reports, 1)
    assert.equal(view.history.past.length, 1)
    assert.equal(view.history.model.styles[0].roadColor, '#aa3300')
    view.deleteStyle('asphalt')
    assert.deepEqual(view.history.model.styles, [])
    view.undo()
    assert.equal(view.history.model.styles[0].name, 'Dirt')
})

test('style row selection is session-only and busy guards preserve selection', () => {
    const view = editor()
    view.history.model.styles = [{ id: 'asphalt', name: 'Asphalt', roadColor: '#123456', roadWidth: 24 }, { id: 'dirt', name: 'Dirt', roadColor: '#aa3300', roadWidth: 24 }]
    const before = structuredClone(view.history.model)
    let focused = null
    view.styleEditors = new Map(view.history.model.styles.map(style => [style.id, { row: { focus() { focused = style.id } } }]))
    view.selectStyle('dirt', true)
    assert.equal(view.selectedStyle, 'dirt')
    assert.equal(focused, 'dirt')
    assert.deepEqual(view.history.model, before)
    assert.equal(view.history.past.length, 0)
    view.busy = true
    view.selectStyle('asphalt', true)
    assert.equal(view.selectedStyle, 'dirt')
    view.busy = false
    assert.throws(() => view.selectStyle('missing'), /Missing road style/)
})

test('style rows support arrow, Home/End and activation keys without intercepting delete buttons', () => {
    const view = editor()
    view.history.model.styles = [{ id: 'asphalt', name: 'Asphalt', roadColor: '#123456', roadWidth: 24 }, { id: 'dirt', name: 'Dirt', roadColor: '#aa3300', roadWidth: 24 }]
    view.styleEditors = new Map(view.history.model.styles.map(style => [style.id, { row: { focus() {} } }]))
    const press = (id, key, button = false) => {
        let handled = false
        view.styleKeyDown({ key, preventDefault() { handled = true }, stopPropagation() {},
            target: { closest(selector) { return selector === 'button' ? button : { dataset: { styleId: id } } } } })
        return handled
    }
    assert.equal(press('asphalt', 'ArrowDown'), true)
    assert.equal(view.selectedStyle, 'dirt')
    press('dirt', 'Home')
    assert.equal(view.selectedStyle, 'asphalt')
    press('asphalt', 'End')
    assert.equal(view.selectedStyle, 'dirt')
    press('dirt', 'ArrowDown')
    assert.equal(view.selectedStyle, 'dirt')
    press('dirt', 'ArrowUp')
    assert.equal(view.selectedStyle, 'asphalt')
    press('dirt', 'Enter')
    assert.equal(view.selectedStyle, 'dirt')
    press('asphalt', ' ')
    assert.equal(view.selectedStyle, 'asphalt')
    assert.equal(press('dirt', 'Enter', true), false)
    assert.equal(view.selectedStyle, 'asphalt')
    assert.equal(press('dirt', 'x'), false)
    assert.equal(view.history.past.length, 0)
})

test('adding a style focuses and selects its name; deleting selects the next row', () => {
    const view = editor()
    const actions = []
    view.styleName = { focus() { actions.push('focus') }, select() { actions.push('select') } }
    view.addStyle()
    assert.equal(view.selectedStyle, view.history.model.styles[0].id)
    assert.deepEqual(actions, ['focus', 'select'])
    const first = view.selectedStyle
    view.addStyle()
    const second = view.selectedStyle
    assert.deepEqual(actions, ['focus', 'select', 'focus', 'select'])
    assert.notEqual(first, second)
    view.deleteStyle(second)
    assert.equal(view.selectedStyle, first)
    view.deleteStyle(first)
    assert.equal(view.selectedStyle, null)
})

test('properties do not edit without selection or while busy', () => {
    const view = editor()
    view.styleName = { value: 'Dirt' }
    view.styleColor = { value: '#aa3300' }
    view.changeStyle(view.styleColor)
    assert.equal(view.history.past.length, 0)
    view.busy = true
    view.selectedStyle = 'missing'
    view.changeStyle(view.styleColor)
    assert.equal(view.history.past.length, 0)
})

test('style width property edits are undoable and invalid widths leave the model untouched', () => {
    const view = editor()
    view.history.model.styles = [{ id: 'wide', name: 'Wide road', roadColor: '#123456', roadWidth: 24 }]
    view.selectedStyle = 'wide'
    view.styleName = { value: 'Wide road' }
    view.styleColor = { value: '#123456' }
    let reports = 0
    view.styleWidth = { value: '80', setCustomValidity() {}, reportValidity() { reports++ } }
    view.changeStyle(view.styleWidth)
    assert.equal(view.history.model.styles[0].roadWidth, 80)
    assert.equal(view.history.past.length, 1)
    view.styleWidth.value = '0'
    view.changeStyle(view.styleWidth)
    assert.equal(reports, 1)
    assert.equal(view.history.model.styles[0].roadWidth, 80)
    view.styleWidth.value = ''
    view.changeStyle(view.styleWidth)
    assert.equal(reports, 2)
    assert.equal(view.history.past.length, 1)
    view.undo()
    assert.equal(view.history.model.styles[0].roadWidth, 24)
})

test('entering Preview fits the road without changing the blueprint', () => {
    const view = editor()
    const before = structuredClone(view.history.model)
    view.zoomFit()
    const fitted = view.camera
    view.camera = { ...fitted, x: fitted.x + 1000 }
    view.togglePreview()
    assert.equal(view.preview, true)
    assert.deepEqual(view.camera, fitted)
    assert.deepEqual(view.history.model, before)
})

test('Fit track includes the widest assigned style with shoulders and outline', () => {
    const view = editor()
    view.history.model.styles = [{ id: 'wide', name: 'Wide road', roadColor: '#123456', roadWidth: 200 }]
    view.history.model.segments[0].styleId = 'wide'
    const model = view.history.model
    const bounds = [...model.points, ...geometry.trackSegments(model).flatMap(segment => [segment.c, segment.d])]
    const padding = 40 + 100 + model.rendering.edgeWidth + model.rendering.outlineWidth
    view.zoomFit()
    for (const point of bounds) {
        assert.ok(view.camera.x <= point.x - padding + 1e-9)
        assert.ok(view.camera.y <= point.y - padding + 1e-9)
        assert.ok(view.camera.x + view.camera.width >= point.x + padding - 1e-9)
        assert.ok(view.camera.y + view.camera.height >= point.y + padding - 1e-9)
    }
})

test('new tracks remain open while Add point extends outside the road', () => {
    assert.deepEqual(model.createBlueprint().roads, [])
    const view = editor()
    view.tool = 'draw'
    view.selected = new Set(['c'])
    view.pointerDown(pointer(800, 600))
    const next = view.history.model
    assert.equal(next.roads[0].closed, false)
    assert.deepEqual(next.points.at(-1), { id: next.points.at(-1).id, x: 800, y: 600 })
    assert.equal(next.segments.length, 3)
    assert.equal(next.segments.at(-1).to, next.points.at(-1).id)
    assert.doesNotMatch(geometry.trackPath(next), / Z$/)
    assert.equal(view.history.past.length, 1)
    view.undo()
    assert.equal(view.history.model.points.length, 3)
})

test('interior and loop selections start a new road, then continue from its new endpoint', () => {
    for (const closed of [false, true]) for (const selected of closed ? ['a', 'b', 'c'] : ['b']) {
        const view = editor()
        view.tool = 'draw'
        view.history.model.roads[0].closed = closed
        model.syncTrackSegments(view.history.model)
        const before = structuredClone(view.history.model)
        view.selected = new Set([selected])
        view.pointerDown(pointer(800, 600))
        const first = view.history.model.points.at(-1)
        assert.equal(first.x, 800)
        assert.equal(first.y, 600)
        assert.deepEqual(view.history.model.roads[0], before.roads[0])
        assert.deepEqual(view.history.model.roads[1].pointIds, [first.id])
        assert.equal(view.history.model.roads[1].closed, false)
        assert.deepEqual([...view.selected], [first.id])
        view.pointerDown(pointer(1000, 700))
        const second = view.history.model.points.at(-1)
        assert.deepEqual(view.history.model.points.map(point => point.id), ['a', 'b', 'c', first.id, second.id])
        assert.deepEqual(view.history.model.roads[1].pointIds, [first.id, second.id])
        assert.deepEqual([...view.selected], [second.id])
        assert.deepEqual(model.validateBlueprint(view.history.model), view.history.model)
        assert.deepEqual(view.history.model.segments.slice(0, before.segments.length), before.segments)
        const drawn = structuredClone(view.history.model)
        view.undo()
        view.undo()
        assert.deepEqual(view.history.model, before)
        view.redo()
        view.redo()
        assert.deepEqual(view.history.model, drawn)
    }
})

test('drawing from an open start prepends; drawing from an open end appends', () => {
    for (const selected of ['a', 'c']) {
        const view = editor()
        view.tool = 'draw'
        view.selected = new Set([selected])
        view.pointerDown(pointer(800, 600))
        const ids = view.history.model.points.map(point => point.id)
        const added = [...view.selected][0]
        assert.deepEqual(ids, selected === 'a' ? [added, 'a', 'b', 'c'] : ['a', 'b', 'c', added])
        assert.deepEqual(view.history.model.roads[0].pointIds, ids)
        assert.equal(view.history.model.roads.length, 1)
        const joined = view.history.model.segments.find(segment => segment.from === added || segment.to === added)
        assert.equal(selected === 'a' ? joined.to : joined.from, selected)
        view.pointerDown(pointer(1000, 700))
        const continued = [...view.selected][0]
        assert.deepEqual(view.history.model.roads[0].pointIds, selected === 'a' ? [continued, ...ids] : [...ids, continued])
        assert.equal(view.history.model.roads.length, 1)
    }
})

test('extending a short road flagged closed keeps it open instead of silently forming a loop', () => {
    const view = editor()
    view.history.model = interaction.deleteTrackPoints(view.history.model, new Set(['b']))
    view.history.model.roads[0].closed = true
    view.tool = 'draw'
    view.selected = new Set(['c'])
    view.pointerDown(pointer(800, 600))
    assert.equal(view.history.model.roads.length, 1)
    assert.equal(view.history.model.roads[0].closed, false)
    assert.equal(view.history.model.segments.length, 2)
    assert.doesNotMatch(geometry.trackPath(view.history.model), / Z$/)
})

test('multiple selected points have no unique drawing origin and do not create off-road points', () => {
    const view = editor()
    view.tool = 'draw'
    view.selected = new Set(['a', 'b'])
    const before = structuredClone(view.history.model)
    view.pointerDown(pointer(800, 600))
    assert.deepEqual(view.history.model, before)
    assert.equal(view.history.past.length, 0)
})

test('clicking the road splits the clicked segment regardless of the selected drawing origin', () => {
    const view = editor()
    view.tool = 'draw'
    view.selected = new Set(['c'])
    view.history.model.segments[0].shape = 'straight'
    view.pointerDown(pointer(300, 100))
    assert.deepEqual(view.history.model.points.map(point => point.id), ['a', [...view.selected][0], 'b', 'c'])
    assert.deepEqual(model.validateBlueprint(view.history.model), view.history.model)
})

test('Add point picks the visible wide road, not a fixed screen-distance threshold', () => {
    const view = editor()
    view.tool = 'draw'
    view.history.model.rendering.roadWidth = 200
    view.history.model.segments[0].shape = 'straight'
    view.pointerDown(pointer(300, 180))
    assert.equal(view.history.model.points.length, 4)
    assert.equal(view.history.model.points[1].x, 300)
    assert.equal(view.history.model.points[1].y, 100)
    assert.deepEqual(view.history.model.segments.slice(0, 2).map(segment => segment.shape), ['straight', 'straight'])
})

test('connecting and reopening ends is undoable and preserves existing segment records', () => {
    const view = editor()
    const before = structuredClone(view.history.model)
    view.toggleLoop()
    assert.equal(view.history.model.roads[0].closed, true)
    assert.equal(view.history.model.segments.length, 3)
    assert.deepEqual(view.history.model.segments.slice(0, 2), before.segments)
    assert.equal(view.history.model.segments.at(-1).from, 'c')
    assert.equal(view.history.model.segments.at(-1).to, 'a')
    assert.match(geometry.trackPath(view.history.model), / Z$/)
    const loop = structuredClone(view.history.model)
    view.toggleLoop()
    assert.deepEqual(view.history.model, before)
    view.undo()
    assert.deepEqual(view.history.model, loop)
    view.undo()
    assert.deepEqual(view.history.model, before)
    view.redo()
    assert.deepEqual(view.history.model, loop)
})

test('Add point connects opposite endpoints without duplicating a point', () => {
    for (const [selected, clicked] of [['c', 'a'], ['a', 'c']]) {
        const view = editor()
        view.tool = 'draw'
        view.selected = new Set([selected])
        const point = view.history.model.points.find(point => point.id === clicked)
        view.pointerDown(pointer(point.x, point.y, { 'data-id': clicked }))
        assert.equal(view.history.model.roads[0].closed, true)
        assert.equal(view.history.model.points.length, 3)
        assert.equal(view.history.past.length, 1)
        assert.equal(view.drag, null)
    }
})

test('loop action refuses incomplete tracks and edits during preview or file operations', () => {
    for (const state of ['short', 'preview', 'busy']) {
        const view = editor()
        if (state === 'short') {
            view.history.model = interaction.deleteTrackPoints(view.history.model, new Set(['c']))
        } else view[state] = true
        const before = structuredClone(view.history.model)
        view.toggleLoop()
        assert.deepEqual(view.history.model, before)
        assert.equal(view.history.past.length, 0)
    }
})

test('Space + left-drag pans without editing or changing the active tool', () => {
    const view = editor()
    view.tool = 'draw'
    view.camera = { x: 0, y: 0, width: 1200, height: 800 }
    const before = structuredClone(view.history.model)
    view.keyDown({ key: ' ', preventDefault() {} })
    view.pointerDown(pointer(100, 100))
    assert.equal(view.drag.kind, 'pan')
    view.pointerMove(pointer(150, 170))
    assert.deepEqual({ ...view.camera }, { x: -50, y: -70, width: 1200, height: 800 })
    view.keyUp({ key: ' ', preventDefault() {} })
    assert.equal(view.drag, null)
    assert.equal(view.tool, 'draw')
    assert.deepEqual(view.history.model, before)
    assert.equal(view.history.past.length, 0)
    assert.throws(() => view.setTool('pan'), /Unknown track tool/)
    assert.throws(() => view.setTool('insert'), /Unknown track tool/)
})

function drawSecondRoad(view) {
    view.tool = 'draw'
    view.keyDown({ key: 'Escape' })
    view.pointerDown(pointer(800, 600))
    view.pointerDown(pointer(1000, 700))
    view.pointerDown(pointer(1100, 400))
    return view.history.model.roads[1]
}

test('the first drawing click creates one open road and one selected point', () => {
    const view = editor()
    view.history = new model.TrackHistory(model.createBlueprint())
    view.tool = 'draw'
    view.pointerDown(pointer(200, 200))
    const value = view.history.model
    assert.equal(value.roads.length, 1)
    assert.equal(value.points.length, 1)
    assert.deepEqual(value.roads[0].pointIds, [value.points[0].id])
    assert.equal(value.roads[0].closed, false)
    assert.deepEqual(value.segments, [])
    assert.deepEqual([...view.selected], [value.points[0].id])
    assert.deepEqual(model.validateBlueprint(value), value)
})

test('deselecting starts a disconnected road and subsequent clicks continue only that road', () => {
    const view = editor()
    const before = structuredClone(view.history.model)
    const geometryBefore = geometry.trackSegments(before)
    const road = drawSecondRoad(view)
    assert.equal(view.history.model.roads.length, 2)
    assert.equal(road.closed, false)
    assert.equal(road.pointIds.length, 3)
    assert.deepEqual(view.history.model.roads[0], before.roads[0])
    assert.deepEqual(view.history.model.segments.slice(0, 2), before.segments)
    assert.deepEqual(geometry.trackSegments(view.history.model).slice(0, 2), geometryBefore)
    assert.equal(view.history.model.segments.length, 4)
    assert.deepEqual(view.history.model.segments.slice(2).map(segment => [segment.from, segment.to]),
        [[road.pointIds[0], road.pointIds[1]], [road.pointIds[1], road.pointIds[2]]])
    assert.deepEqual([...view.selected], [road.pointIds[2]])
    const drawn = structuredClone(view.history.model)
    for (let step = 0; step < 3; step++) view.undo()
    assert.deepEqual(view.history.model, before)
    for (let step = 0; step < 3; step++) view.redo()
    assert.deepEqual(view.history.model, drawn)
})

test('selecting an earlier road resumes it without changing the newer road', () => {
    const view = editor()
    const second = structuredClone(drawSecondRoad(view))
    const segmentsBefore = structuredClone(view.history.model.segments.slice(2))
    view.setTool('select')
    view.pointerDown(pointer(500, 500, { 'data-id': 'c' }))
    view.pointerUp(pointer(500, 500, { 'data-id': 'c' }))
    view.setTool('draw')
    view.pointerDown(pointer(200, 700))
    const added = [...view.selected][0]
    assert.deepEqual(view.history.model.roads[0].pointIds, ['a', 'b', 'c', added])
    assert.deepEqual(view.history.model.roads[1], second)
    assert.deepEqual(view.history.model.segments.slice(3), segmentsBefore)
})

test('connect/open applies only to one selected road and never joins different roads', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    view.pointerDown(pointer(800, 600, { 'data-id': second.pointIds[0] }))
    assert.equal(view.history.model.roads[1].closed, true)
    assert.equal(view.history.model.roads[0].closed, false)
    view.selected = new Set(['b'])
    view.toggleLoop()
    assert.equal(view.history.model.roads[0].closed, true)
    assert.equal(view.history.model.roads[1].closed, true)
    view.selected = new Set([second.pointIds[1]])
    view.toggleLoop()
    assert.equal(view.history.model.roads[1].closed, false)
    assert.equal(view.history.model.roads[0].closed, true)
    view.selected.clear()
    const before = structuredClone(view.history.model)
    view.toggleLoop()
    assert.deepEqual(view.history.model, before)
    view.selected = new Set(['a', second.pointIds[0]])
    view.toggleLoop()
    assert.deepEqual(view.history.model, before)
    view.selected.clear()
    view.selectedSegment = view.history.model.segments.at(-1).id
    view.toggleLoop()
    assert.equal(view.history.model.roads[1].closed, true)
})

test('deleting points removes empty roads without connecting their neighbors and is undoable', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    const before = structuredClone(view.history.model)
    view.selected = new Set(second.pointIds)
    view.deleteSelected()
    assert.equal(view.history.model.roads.length, 1)
    assert.deepEqual(view.history.model.roads[0], before.roads[0])
    assert.deepEqual(view.history.model.segments, before.segments.slice(0, 2))
    view.undo()
    assert.deepEqual(view.history.model, before)
    view.selected = new Set(view.history.model.points.map(point => point.id))
    view.deleteSelected()
    assert.deepEqual(view.history.model.roads, [])
    assert.deepEqual(view.history.model.points, [])
    assert.deepEqual(view.history.model.segments, [])
})

test('on-road insertion in a later road uses segment ownership, not its global index as a point index', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    const before = structuredClone(view.history.model)
    const index = 2
    const segment = geometry.trackSegments(before)[index]
    const point = geometry.segmentPoint(segment, 0.5)
    view.selected.clear()
    view.pointerDown(pointer(point.x, point.y))
    const added = [...view.selected][0]
    assert.deepEqual(view.history.model.roads[1].pointIds, [second.pointIds[0], added, ...second.pointIds.slice(1)])
    assert.deepEqual(view.history.model.roads[0], before.roads[0])
    assert.deepEqual(view.history.model.segments.slice(0, 2), before.segments.slice(0, 2))
    assert.equal(view.history.model.roads.length, 2)
    assert.deepEqual(model.validateBlueprint(view.history.model), view.history.model)
})

test('point operations fail loudly for a missing drawing origin or segment', () => {
    const value = editor().history.model
    assert.throws(() => interaction.addTrackPoint(value, { id: 'new', x: 800, y: 600 }, 'missing'), /Missing drawing origin/)
    assert.throws(() => interaction.insertTrackPoint(value, 100, { id: 'new', x: 300, y: 100 }, 0.5), /Invalid segment insertion/)
})

test('the footer shows document status without instructional tool hints', () => {
    const view = editor()
    view.status = {}
    view.camera = { x: 0, y: 0, width: 1200, height: 800 }
    for (const tool of ['draw', 'select']) {
        view.tool = tool
        view.updateStatus()
        assert.doesNotMatch(view.status.textContent, /Click|Space|Esc|undefined/)
        assert.match(view.status.textContent, /100%$/)
    }
    view.preview = true
    view.updateStatus()
    assert.match(view.status.textContent, / · Preview$/)
    view.preview = false
    view.drag = { kind: 'move', draft: view.history.model, mergeTarget: 'target' }
    view.updateStatus()
    assert.match(view.status.textContent, / · Release to merge roads$/)
})

test('Split removes the selected point and disconnects its two sides in one undo step', () => {
    const view = editor()
    view.selected = new Set(['b'])
    const before = structuredClone(view.history.model)
    view.splitSelected()
    assert.deepEqual(view.history.model.points.map(point => point.id), ['a', 'c'])
    assert.deepEqual(view.history.model.roads.map(road => road.pointIds), [['a'], ['c']])
    assert.deepEqual(view.history.model.segments, [])
    assert.equal(view.selected.size, 0)
    assert.equal(view.selectedSegment, null)
    assert.equal(view.history.past.length, 1)
    const split = structuredClone(view.history.model)
    view.undo()
    assert.deepEqual(view.history.model, before)
    view.redo()
    assert.deepEqual(view.history.model, split)
})

test('Split opens a loop at the removed point without joining the new endpoints', () => {
    const view = editor()
    view.history.model.roads[0].closed = true
    model.syncTrackSegments(view.history.model)
    const closing = structuredClone(view.history.model.segments[2])
    view.selected = new Set(['b'])
    view.splitSelected()
    assert.equal(view.history.model.roads.length, 1)
    assert.equal(view.history.model.roads[0].closed, false)
    assert.deepEqual(view.history.model.roads[0].pointIds, ['c', 'a'])
    assert.deepEqual(view.history.model.segments, [closing])
})

test('Split requires one point and refuses preview or busy edits', () => {
    for (const state of ['none', 'multiple', 'preview', 'busy']) {
        const view = editor()
        view.selected = new Set(state === 'none' ? [] : state === 'multiple' ? ['a', 'b'] : ['b'])
        if (state === 'preview' || state === 'busy') view[state] = true
        const before = structuredClone(view.history.model)
        view.splitSelected()
        assert.deepEqual(view.history.model, before)
        assert.equal(view.history.past.length, 0)
    }
})

test('endpoint drag previews a merge and commits one joined road with a single surviving point', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    view.tool = 'select'
    const before = structuredClone(view.history.model)
    const steps = view.history.past.length
    view.pointerDown(pointer(500, 500, { 'data-id': 'c' }))
    view.pointerMove(pointer(800, 600))
    assert.equal(view.drag.mergeTarget, second.pointIds[0])
    assert.deepEqual(view.history.model, before)
    const draftPoint = view.drag.draft.points.find(point => point.id === 'c')
    assert.deepEqual(draftPoint, { id: 'c', x: 800, y: 600 })
    view.pointerUp(pointer(800, 600))
    const joined = view.history.model
    assert.equal(joined.roads.length, 1)
    assert.deepEqual(joined.roads[0].pointIds, ['a', 'b', ...second.pointIds])
    assert.equal(joined.points.length, 5)
    assert.equal(joined.points.some(point => point.id === 'c'), false)
    assert.deepEqual([...view.selected], [second.pointIds[0]])
    assert.equal(view.history.past.length, steps + 1)
    assert.deepEqual(model.validateBlueprint(joined), joined)
    view.undo()
    assert.deepEqual(view.history.model, before)
    view.redo()
    assert.deepEqual(view.history.model, joined)
})

test('merge cancellation and leaving the target restore ordinary movement semantics', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    view.tool = 'select'
    const before = structuredClone(view.history.model)
    const steps = view.history.past.length
    view.pointerDown(pointer(500, 500, { 'data-id': 'c' }))
    view.pointerMove(pointer(800, 600))
    assert.equal(view.drag.mergeTarget, second.pointIds[0])
    view.pointerCancel(pointer(800, 600))
    assert.deepEqual(view.history.model, before)
    assert.equal(view.history.past.length, steps)
    view.pointerDown(pointer(500, 500, { 'data-id': 'c' }))
    view.pointerMove(pointer(800, 600))
    view.pointerMove(pointer(700, 700))
    assert.equal(view.drag.mergeTarget, null)
    view.pointerUp(pointer(700, 700))
    assert.equal(view.history.model.roads.length, 2)
    assert.equal(view.history.model.points.length, 6)
    assert.deepEqual(view.history.model.points.find(point => point.id === 'c'), { id: 'c', x: 700, y: 700 })
})

test('endpoint merging lands on the exact target even when grid snapping is enabled', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    view.tool = 'select'
    view.history.model.settings.snap = true
    const target = view.history.model.points.find(point => point.id === second.pointIds[0])
    target.x = 801
    target.y = 601
    view.pointerDown(pointer(500, 500, { 'data-id': 'c' }))
    view.pointerUp(pointer(801, 601))
    assert.equal(view.history.model.roads.length, 1)
    assert.deepEqual(view.history.model.points.find(point => point.id === target.id), target)
})

test('click-connecting a newly drawn two-point road preserves its last point', () => {
    const view = editor()
    view.history = new model.TrackHistory(model.createBlueprint())
    view.tool = 'draw'
    view.pointerDown(pointer(100, 100))
    view.pointerDown(pointer(300, 100))
    const sourceId = view.history.model.roads[0].pointIds[1]
    view.keyDown({ key: 'Escape' })
    view.pointerDown(pointer(700, 100))
    view.pointerDown(pointer(900, 100))
    const targetId = view.history.model.roads[1].pointIds[0]
    const before = structuredClone(view.history.model)
    view.selected = new Set([sourceId])
    const target = before.points.find(point => point.id === targetId)
    view.pointerDown(pointer(target.x, target.y, { 'data-id': targetId }))
    assert.deepEqual(view.history.model.points, before.points)
    assert.equal(view.history.model.points.length, 4)
    assert.equal(view.history.model.roads.length, 1)
    assert.equal(view.history.model.segments.length, 3)
    assert.deepEqual(view.history.model.roads[0].pointIds, before.roads.flatMap(road => road.pointIds))
})

test('clicking another road endpoint adds a connection and keeps both points in every orientation', () => {
    for (const sourceId of ['a', 'c']) for (const targetEnd of [0, 2]) {
        const view = editor()
        const second = drawSecondRoad(view)
        const targetId = second.pointIds[targetEnd]
        view.selected = new Set([sourceId])
        const before = structuredClone(view.history.model)
        const steps = view.history.past.length
        const target = before.points.find(point => point.id === targetId)
        view.pointerDown(pointer(target.x, target.y, { 'data-id': targetId }))
        assert.deepEqual(view.history.model.points, before.points)
        assert.equal(view.history.model.segments.length, before.segments.length + 1)
        const prefix = sourceId === 'a' ? ['c', 'b', 'a'] : ['a', 'b', 'c']
        const suffix = targetEnd === 0 ? second.pointIds : [...second.pointIds].reverse()
        assert.equal(view.history.model.roads.length, 1)
        assert.deepEqual(view.history.model.roads[0].pointIds, [...prefix, ...suffix])
        const bridge = view.history.model.segments.find(segment => segment.from === sourceId && segment.to === targetId)
        assert.equal(bridge.shape, 'curve')
        assert.equal(bridge.handles, null)
        assert.equal(bridge.styleId, null)
        const expected = structuredClone(view.history.model)
        assert.deepEqual([...view.selected], [targetId])
        assert.equal(view.selectedSegment, null)
        assert.equal(view.drag, null)
        assert.equal(view.history.past.length, steps + 1)
        view.pointerUp(pointer(target.x, target.y))
        assert.equal(view.history.past.length, steps + 1)
        view.undo()
        assert.deepEqual(view.history.model, before)
        view.redo()
        assert.deepEqual(view.history.model, expected)
    }
})

test('endpoint clicks connect to the clicked point even when other endpoints overlap it', () => {
    const view = editor()
    const second = drawSecondRoad(view)
    const first = view.history.model.points.find(point => point.id === second.pointIds[0])
    const target = view.history.model.points.find(point => point.id === second.pointIds[2])
    target.x = first.x
    target.y = first.y
    view.selected = new Set(['c'])
    const points = structuredClone(view.history.model.points)
    view.pointerDown(pointer(target.x, target.y, { 'data-id': target.id }))
    assert.deepEqual(view.history.model.points, points)
    assert.deepEqual(view.history.model.roads[0].pointIds, ['a', 'b', 'c', ...[...second.pointIds].reverse()])
    assert.deepEqual([...view.selected], [target.id])
})

test('endpoint clicking does not connect with Shift, Select, interior/loop points or ambiguous selections', () => {
    for (const state of ['shift', 'select', 'source-interior', 'target-interior', 'source-loop', 'target-loop', 'multiple', 'none']) {
        const view = editor()
        const second = drawSecondRoad(view)
        const sourceId = state === 'source-interior' ? 'b' : 'c'
        const targetId = second.pointIds[state === 'target-interior' ? 1 : 0]
        view.selected = new Set(state === 'none' ? [] : state === 'multiple' ? ['a', 'c'] : [sourceId])
        if (state === 'select') view.tool = 'select'
        if (state === 'source-loop') view.history.model.roads[0].closed = true
        if (state === 'target-loop') view.history.model.roads[1].closed = true
        model.syncTrackSegments(view.history.model)
        const before = structuredClone(view.history.model)
        const steps = view.history.past.length
        const target = before.points.find(point => point.id === targetId)
        view.pointerDown(pointer(target.x, target.y, { 'data-id': targetId }, { shiftKey: state === 'shift' }))
        view.pointerUp(pointer(target.x, target.y))
        assert.deepEqual(view.history.model, before)
        assert.equal(view.history.past.length, steps)
    }
})

test('group dragging never merges roads, even when an endpoint is over another endpoint', () => {
    const view = editor()
    drawSecondRoad(view)
    view.tool = 'select'
    view.selected = new Set(['b', 'c'])
    view.pointerDown(pointer(500, 500, { 'data-id': 'c' }))
    view.pointerUp(pointer(800, 600))
    assert.equal(view.history.model.roads.length, 2)
    assert.equal(view.history.model.points.length, 6)
})
