import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addTrackPoint, deleteTrackPoints, mergeTrackEndpoints, setFinishPoint, splitTrackPoint } from '../src/interaction.mjs'
import { createBlueprint, syncTrackSegments, validateBlueprint } from '../src/model.mjs'
import { exportBlueprint } from '../src/svg.mjs'

function route(closed = false) {
    const model = createBlueprint()
    model.points = ['a', 'b', 'c'].map((id, i) => ({ id, x: (i + 1) * 100, y: 120 }))
    model.roads.push({ id: 'road', closed, pointIds: ['a', 'b', 'c'] })
    return syncTrackSegments(model)
}

test('legacy import makes the first route point explicit and rejects dangling IDs', () => {
    const model = route()
    delete model.finishPointId
    model.points.reverse()
    assert.equal(validateBlueprint(model).finishPointId, 'a')
    assert.throws(() => validateBlueprint({ ...model, finishPointId: 'missing' }), /finish point/)
    assert.throws(() => validateBlueprint({ ...model, finishPointId: null }), /finish point/)
})

test('deletion skips removed points, wraps loops, and restores a finish after an empty track', () => {
    assert.equal(deleteTrackPoints(setFinishPoint(route(true), 'c'), new Set(['c', 'a'])).finishPointId, 'b')
    assert.equal(deleteTrackPoints(setFinishPoint(route(), 'c'), new Set(['c'])).finishPointId, 'b')
    const empty = deleteTrackPoints(route(), new Set(['a', 'b', 'c']))
    assert.equal(validateBlueprint(empty).finishPointId, null)
    assert.equal(addTrackPoint(empty, { id: 'new', x: 0, y: 0 }).finishPointId, 'new')
})

test('splitting a finish uses the next point and welding retains the surviving point ID', () => {
    assert.equal(splitTrackPoint(setFinishPoint(route(), 'b'), 'b').finishPointId, 'c')
    const model = addTrackPoint(setFinishPoint(route(), 'c'), { id: 'other', x: 450, y: 120 })
    const joined = mergeTrackEndpoints(model, 'c', 'other')
    assert.equal(validateBlueprint(joined).finishPointId, 'other')
})

test('export writes exactly one marker at the selected point and preserves its ID', () => {
    const svg = exportBlueprint(setFinishPoint(route(), 'b'))
    assert.match(svg, /&quot;finishPointId&quot;:&quot;b&quot;/)
    assert.equal(svg.match(/data-element="finish-line"/g).length, 1)
    assert.match(svg, /data-element="finish-line" transform="translate\(200 120\) rotate\(0\)"/)
    assert.match(svg, /<polyline points=/)
    assert.doesNotMatch(exportBlueprint(createBlueprint()), /data-element="finish-line"/)
})
