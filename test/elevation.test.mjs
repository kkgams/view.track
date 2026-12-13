import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insertTrackPoint } from '../src/interaction.mjs'
import { createBlueprint, syncTrackSegments, TrackHistory, validateBlueprint } from '../src/model.mjs'
import { exportBlueprint } from '../src/svg.mjs'

function ramp() {
    const model = createBlueprint()
    model.points = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 80, y: 0, elevationM: 1.5 }]
    model.roads = [{ id: 'road', closed: false, pointIds: ['a', 'b'] }]
    syncTrackSegments(model)
    model.segments[0].shape = 'straight'
    return model
}

test('elevation survives export and undo but does not change the top-down artwork', () => {
    const model = ramp()
    const history = new TrackHistory(model)
    const raised = structuredClone(history.model)
    raised.points[1].elevationM = 2
    assert.ok(history.commit(raised))
    const svg = exportBlueprint(history.model)
    assert.match(svg, /&quot;elevationM&quot;:2/)
    assert.equal(svg.split('<g id="track-artwork">')[1], exportBlueprint(model).split('<g id="track-artwork">')[1])
    assert.ok(history.undo())
    assert.equal(history.model.points[1].elevationM, 1.5)
})

test('inserting a point on a ramp interpolates its elevation', () => {
    const inserted = insertTrackPoint(ramp(), 0, { id: 'mid', x: 20, y: 0 }, .25)
    assert.equal(validateBlueprint(inserted).points[1].elevationM, .375)
})

test('point elevation must be a nonnegative finite number in metres', () => {
    for (const elevationM of [-1, Infinity, NaN, 1001, '1.5', null]) {
        const model = ramp()
        model.points[1].elevationM = elevationM
        assert.throws(() => validateBlueprint(model), /point elevation/)
    }
})
