import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBlueprint, syncTrackSegments, validateBlueprint } from '../src/model.mjs'
import { exportBlueprint, loadTrackThemes, renderTrack, resolveTrackTheme } from '../src/svg.mjs'

const colors = {
    roadColor: '#454b55', edgeColor: '#eeeeee', outlineColor: '#15191f',
    centerlineColor: '#f5d76e', finishColor: '#ffffff', finishOutlineColor: '#15202b',
}

test('project themes require opaque paint colors and cannot supply geometry', () => {
    assert.deepEqual([...loadTrackThemes({}).keys()], ['default'])
    assert.throws(() => loadTrackThemes({ themes: {} }), /nonempty/)
    assert.throws(() => loadTrackThemes({ themes: { broken: { name: 'Broken', colors: {} } } }), /roadColor/)
    const themes = loadTrackThemes({ themes: {
        solara: { name: 'Solara', colors: { ...colors, roadWidth: 99 }, track: '<rect/>' },
    } })
    assert.deepEqual(themes.get('solara'), { name: 'Solara', colors })
    assert.equal(resolveTrackTheme(themes), 'solara')
    assert.throws(() => resolveTrackTheme(themes, 'default'), /Unknown track theme/)
})

test('changing themes changes paint only, even when the route crosses itself', () => {
    const model = createBlueprint()
    model.points = [[-40, -40], [40, 40], [-40, 40], [40, -40]].map(([x,y], i) => ({ id: `p${i}`, x, y }))
    model.roads = [{ id: 'road', closed: true, pointIds: model.points.map(p => p.id) }]
    syncTrackSegments(model)
    model.segments.forEach(segment => { segment.shape = 'straight' })
    model.finishPointId = 'p0'
    model.themeId = 'solara'
    const themes = loadTrackThemes({ themes: {
        solara: { name: 'Solara', colors },
        centerline: { name: 'Centerline', colors: { ...colors, roadColor: '#263b50', finishColor: '#dc6831' } },
    } })
    assert.match(renderTrack(model, 'track-local', undefined, themes.get('solara')), /id="track-local".*\n.*href="#track-local"/)
    const first = exportBlueprint(model, themes.get('solara'))
    const second = exportBlueprint({ ...model, themeId: 'centerline' }, themes.get('centerline'))
    assert.notEqual(first, second)
    const shape = svg => svg.replace(/<metadata[^\n]+\n/, '').replace(/#[0-9a-f]{6}/g, '#000000')
    assert.equal(shape(first), shape(second))
    assert.match(first, /&quot;themeId&quot;:&quot;solara&quot;/)
    assert.match(first, /<rect[^>]*fill="#ffffff"\/>\s*<g id="track-artwork">/)
    assert.match(first, /data-element="finish-line"/)
    assert.throws(() => validateBlueprint({ ...model, themeId: 'Solara planet' }), /themeId/)
})

test('legacy local presets are removed while their active road settings are preserved', () => {
    const model = createBlueprint()
    model.rendering.roadWidth = 67.5
    const migrated = validateBlueprint({ ...model, themeName: 'Old theme', themes: [] })
    assert.deepEqual(migrated, model)
})
