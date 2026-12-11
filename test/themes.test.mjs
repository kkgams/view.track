import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addTrackPoint } from '../src/interaction.mjs'
import { createBlueprint, validateBlueprint } from '../src/model.mjs'
import { compileTrackThemeSvg, exportBlueprint, loadTrackThemes, renderTrack, resolveTrackTheme, SVG_NS } from '../src/svg.mjs'

const track = '<svg><use href="#track-centerline"/></svg>'
const finish = '<svg><line/></svg>'

test('only an omitted catalog gets the built-in; declared themes load inline and file artwork', async () => {
    const reads = []
    const read = async path => { reads.push(path); return track }
    const compile = (source, role) => `${role}:${source}`
    const builtIn = await loadTrackThemes({}, read, compile)
    assert.deepEqual([...builtIn.keys()], ['default'])
    await assert.rejects(loadTrackThemes({ themes: {} }, read, compile), /nonempty/)
    await assert.rejects(loadTrackThemes({ themes: { broken: { name: 'Broken' } } }, read, compile), /missing track artwork/)
    const themes = await loadTrackThemes({ themes: { solara: { name: 'Solara', elements: { track: 'themes/road.svg', finish } } } }, read, compile)
    assert.deepEqual(reads, ['themes/road.svg'])
    assert.deepEqual([...themes.keys()], ['solara'])
    assert.equal(themes.get('solara').track, `track:${track}`)
    assert.equal(themes.get('solara').finish, `finish:${finish}`)
    assert.equal(resolveTrackTheme(themes), 'solara')
    assert.throws(() => resolveTrackTheme(themes, 'default'), /Unknown track theme/)
})

// Exercise the art compiler at the DOM boundary without a browser dependency.
function parserWith(tag, attrs = {}) {
    const attributes = Object.entries(attrs).map(([name, value]) => ({ name, value, namespaceURI: null }))
    const child = { localName: tag, namespaceURI: SVG_NS, attributes, children: [], getAttribute: name => attrs[name] }
    return class { parseFromString() {
        return { querySelector: () => null, documentElement: { localName: 'svg', namespaceURI: SVG_NS, children: [child] } }
    } }
}

test('SVG roles allow the editor route reference but reject active or external artwork', () => {
    assert.equal(compileTrackThemeSvg(track, 'track', parserWith('use', { href: '#track-centerline' })), '<use href="#track-centerline"></use>')
    assert.throws(() => compileTrackThemeSvg(track, 'track', parserWith('use', { href: 'other.svg#road' })), /unsupported attribute href/)
    assert.throws(() => compileTrackThemeSvg(finish, 'finish', parserWith('line', { onclick: 'alert(1)' })), /unsupported attribute onclick/)
    assert.throws(() => compileTrackThemeSvg(finish, 'finish', parserWith('script')), /unsupported element script/)
})

test('selected theme artwork shares the route and finish in preview and standalone export', () => {
    const model = addTrackPoint(createBlueprint(), { id: 'a', x: -40, y: 120 })
    model.themeId = 'solara'
    const theme = { track: '<use href="#track-centerline" stroke="#bad111"/>', finish: '<circle r="0.25"/>' }
    assert.match(renderTrack(model, 'track-local', undefined, theme), /id="track-local".*href="#track-local"/)
    const svg = exportBlueprint(model, theme)
    assert.match(svg, /&quot;themeId&quot;:&quot;solara&quot;/)
    assert.match(svg, /<rect[^>]*fill="#ffffff"\/>\s*<g id="track-artwork">/)
    assert.match(svg, /id="track-centerline".*href="#track-centerline"/)
    assert.match(svg, /translate\(-40 120\) rotate\(0\) scale\(24\).*<circle r="0.25"\/>/)
    assert.equal(model.rendering.roadWidth, 24)
    assert.throws(() => validateBlueprint({ ...model, themeId: 'Solara planet' }), /themeId/)
})

test('legacy local presets are removed while their active road settings are preserved', () => {
    const model = createBlueprint()
    model.rendering.roadWidth = 67.5
    const migrated = validateBlueprint({ ...model, themeName: 'Old theme', themes: [] })
    assert.deepEqual(migrated, model)
})
