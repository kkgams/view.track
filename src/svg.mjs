import {
    roadSurfacePath,
    segmentPath,
    trackPaintBounds,
    trackPath,
    trackRoadMesh,
    trackRoadWidths,
    trackSegments,
} from "./geometry.mjs"
import { isTrackThemeId, trackRoads, validateBlueprint } from "./model.mjs"

export const SVG_NS = "http://www.w3.org/2000/svg"
export function escapeXml(text) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Replace XML-invalid control characters before writing SVG.
    const invalidXmlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ud800-\udfff]/gu
    return String(text)
        .replace(invalidXmlCharacters, "\ufffd")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;")
}

const THEME_TAGS = new Set(["g", "path", "line", "rect", "circle", "ellipse", "polyline", "polygon", "use"])
const THEME_ATTRS = new Set([
    "d",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "width",
    "height",
    "points",
    "transform",
    "fill",
    "fill-rule",
    "fill-opacity",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-opacity",
    "opacity",
])

// Theme files are static artwork, not arbitrary SVG documents or live markup.
export function compileTrackThemeSvg(source, role, Parser = DOMParser) {
    const fail = (message) => {
        throw new Error(`Theme ${role}: ${message}`)
    }
    if (typeof source !== "string" || /<!DOCTYPE|<!ENTITY/i.test(source)) fail("expected static SVG")
    const xml = new Parser().parseFromString(source, "image/svg+xml")
    const root = xml.documentElement
    if (xml.querySelector("parsererror") || root.localName !== "svg" || root.namespaceURI !== SVG_NS)
        fail("expected an SVG root with the SVG namespace")
    let usesTrack = false
    const draw = (element) => {
        const tag = element.localName
        if (element.namespaceURI !== SVG_NS || !THEME_TAGS.has(tag)) fail(`unsupported element ${tag}`)
        const attrs = [...element.attributes].map(({ name, value, namespaceURI }) => {
            if (!namespaceURI && name === "href" && tag === "use" && role === "track" && value === "#track-centerline")
                usesTrack = true
            else if (namespaceURI || !THEME_ATTRS.has(name) || /url\s*\(/i.test(value))
                fail(`unsupported attribute ${name}`)
            return ` ${name}="${escapeXml(value)}"`
        })
        if (tag === "use" && element.getAttribute("href") !== "#track-centerline")
            fail("use must reference #track-centerline")
        return `<${tag}${attrs.join("")}>${[...element.children].map(draw).join("")}</${tag}>`
    }
    const markup = [...root.children].map(draw).join("")
    if (!markup || (role === "track" && !usesTrack))
        fail("expected artwork referencing #track-centerline for the track")
    return markup
}

export async function loadTrackThemes(config, readText, compile = compileTrackThemeSvg) {
    if (!Object.hasOwn(config, "themes")) return new Map([["default", { name: "Default" }]])
    const { themes } = config
    if (!themes || typeof themes !== "object" || Array.isArray(themes) || !Object.keys(themes).length)
        throw new Error("view.track themes must be a nonempty object")
    return new Map(
        await Promise.all(
            Object.entries(themes).map(async ([id, theme]) => {
                if (!isTrackThemeId(id) || typeof theme?.name !== "string" || !theme.name.trim())
                    throw new Error(`Invalid track theme: ${id}`)
                const read = async (role) => {
                    const value = theme.elements?.[role]
                    if (typeof value !== "string" || !value.trim())
                        throw new Error(`Theme ${id} is missing ${role} artwork`)
                    try {
                        return compile(value.trimStart().startsWith("<") ? value : await readText(value), role)
                    } catch (error) {
                        throw new Error(`Theme ${id}: ${error.message}`)
                    }
                }
                return [id, { name: theme.name, track: await read("track"), finish: await read("finish") }]
            }),
        ),
    )
}

export function resolveTrackTheme(themes, themeId) {
    // Legacy files without a theme adopt the first project theme on open.
    const id = themeId ?? themes.keys().next().value
    if (!themes.has(id)) throw new Error(`Unknown track theme “${id}”`)
    return id
}

export function renderTrack(model, id = "track-centerline", simpleColor = "#263b50", theme) {
    if (theme?.track) {
        const ref = escapeXml(id)
        const artwork = theme.track.replaceAll('href="#track-centerline"', `href="#${ref}"`)
        return `<defs><path d="${trackPath(model)}" id="${ref}"/></defs><g pointer-events="none">${artwork}</g>`
    }
    const style = model.rendering
    const reference = escapeXml(id)
    const use = (color, width, dash = "") =>
        `<use href="#${reference}" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`
    const profiles = trackRoadWidths(model)
    const roadWidth = profiles.length ? profiles[0].width : style.roadWidth
    const edgeWidth = roadWidth + 2 * style.edgeWidth
    // Keep the exact centerline for markings; vary only the generated road surface.
    const styles = new Map(model.styles.map((style) => [style.id, style]))
    const colored =
        style.mode === "road"
            ? trackSegments(model).filter((segment) => model.segments[segment.index].styleId !== null)
            : []
    const capsByIndex = trackRoads(model).flatMap((road) => {
        const closed = road.closed && road.points.length > 2
        return road.segments.map((_, index) => ({
            start: !closed && index === 0,
            end: !closed && index === road.segments.length - 1,
        }))
    })
    const varying = style.mode === "road" && profiles.some((profile) => profile.width !== roadWidth)
    const meshes = varying ? trackRoadMesh(model, profiles) : []
    const overrides = colored.map((segment) => {
        const roadStyle = styles.get(model.segments[segment.index].styleId)
        if (!roadStyle) throw new Error("Missing road style")
        const color = roadStyle.roadColor
        if (varying) {
            const caps = capsByIndex[segment.index]
            return `<path d="${roadSurfacePath(meshes[segment.index], 0, caps)}" fill="${color}"/>`
        }
        let markup = `<path d="${segmentPath(segment)}" stroke="${color}" stroke-width="${roadWidth}" stroke-linecap="butt"/>`
        // Internal color boundaries are flat; only open-route ends need round caps.
        const caps = capsByIndex[segment.index]
        if (caps.start || caps.end) {
            for (const point of [...(caps.start ? [segment.a] : []), ...(caps.end ? [segment.b] : [])]) {
                markup += `<circle cx="${point.x}" cy="${point.y}" r="${roadWidth / 2}" fill="${color}" stroke="none"/>`
            }
        }
        return markup
    })
    const surface = (color, padding) =>
        `<path d="${meshes.map((mesh) => roadSurfacePath(mesh, padding)).join(" ")}" fill="${color}"/>`
    const layers =
        style.mode === "centerline"
            ? [use(simpleColor, 12)]
            : [
                  varying
                      ? surface(style.outlineColor, style.edgeWidth + style.outlineWidth)
                      : use(style.outlineColor, edgeWidth + 2 * style.outlineWidth),
                  varying ? surface(style.edgeColor, style.edgeWidth) : use(style.edgeColor, edgeWidth),
                  varying ? surface(style.roadColor, 0) : use(style.roadColor, roadWidth),
                  ...overrides,
                  ...(style.centerlineVisible ? [use(style.centerlineColor, 1.5, style.centerlineDash)] : []),
              ]
    return `<defs><path d="${trackPath(model)}" id="${reference}"/></defs>\n<g fill="none" stroke-linecap="round" stroke-linejoin="round" pointer-events="none">${layers.join("")}</g>`
}

export function renderFinishLine(model, theme) {
    if (model.finishPointId === null) return ""
    const point = model.points.find(({ id }) => id === model.finishPointId)
    if (!point) throw new Error("Missing finish point")
    const segments = trackSegments(model)
    const outgoing = segments.find(({ a }) => a === point)
    const incoming = segments.find(({ b }) => b === point)
    const segment = outgoing ?? incoming
    const width = segment
        ? trackRoadWidths(model)[segment.index][outgoing ? "start" : "end"]
        : model.rendering.roadWidth
    const tangent = outgoing ? outgoing.c : incoming?.d
    const tip = tangent && (tangent.x !== point.x || tangent.y !== point.y) ? tangent : (outgoing?.b ?? incoming?.a)
    const angle = tip ? (Math.atan2(tip.y - point.y, tip.x - point.x) * 180) / Math.PI + (outgoing ? 0 : 180) : 0
    if (theme?.finish)
        return `<g data-element="finish-line" transform="translate(${point.x} ${point.y}) rotate(${angle}) scale(${width})" pointer-events="none"><title>Finish line</title>${theme.finish}</g>`
    const half = width / 2
    const size = Math.max(3, width / 6)
    return `<g data-element="finish-line" transform="translate(${point.x} ${point.y}) rotate(${angle})" pointer-events="none"><title>Finish line</title><line y1="${-half}" y2="${half}" stroke="#15202b" stroke-width="${size + 2}"/><line y1="${-half}" y2="${half}" stroke="#ffffff" stroke-width="${size}"/>${segment ? `<polyline points="${size},${-size} ${size * 2},0 ${size},${size}" fill="none" stroke="#ffffff" stroke-width="2"/>` : ""}</g>`
}

// Camera-only updates keep the browser's wheel-gesture target mounted.
export function updateTrackViewport(svg, camera) {
    svg.setAttribute("viewBox", `${camera.x} ${camera.y} ${camera.width} ${camera.height}`)
    const matrix = svg.getScreenCTM()
    if (!matrix || matrix.a <= 0) throw new Error("Track SVG has no screen transform")
    const scale = matrix.a
    const background = svg.querySelector('[data-element="viewport-background"]')
    if (!background) throw new Error("Track SVG is missing its viewport background")
    // preserveAspectRatio keeps road geometry undistorted but can expose space
    // beyond the viewBox. Paint the entire SVG viewport, including those margins.
    const viewport = svg.getBoundingClientRect()
    const inverse = matrix.inverse()
    const start = new DOMPoint(viewport.left, viewport.top).matrixTransform(inverse)
    const end = new DOMPoint(viewport.right, viewport.bottom).matrixTransform(inverse)
    for (const [name, value] of Object.entries({
        x: start.x,
        y: start.y,
        width: end.x - start.x,
        height: end.y - start.y,
    }))
        background.setAttribute(name, value)
    const origin = svg.querySelector('[data-element="origin-marker"]')
    if (origin) origin.setAttribute("transform", `scale(${1 / scale})`)
    for (const point of svg.querySelectorAll('[data-element="points"] circle:not([data-element="merge-target"])')) {
        point.setAttribute("r", 9 / scale)
        point.setAttribute("stroke-width", 3 / scale)
    }
    for (const target of svg.querySelectorAll('[data-element="merge-target"]')) {
        target.setAttribute("r", 14 / scale)
        target.setAttribute("stroke-width", 2 / scale)
    }
    for (const handle of svg.querySelectorAll('[data-element="segment-overlay"] circle')) {
        handle.setAttribute("r", 7 / scale)
        handle.setAttribute("stroke-width", 2 / scale)
    }
    for (const line of svg.querySelectorAll('[data-element="segment-overlay"] line'))
        line.setAttribute("stroke-width", 1.5 / scale)
    const highlight = svg.querySelector('[data-element="segment-highlight"]')
    if (highlight) highlight.setAttribute("stroke-width", 3 / scale)
    const box = svg.querySelector('[data-element="selection-box"]')
    if (box) {
        box.setAttribute("stroke-width", 1.5 / scale)
        box.setAttribute("stroke-dasharray", `${4 / scale} ${4 / scale}`)
    }
}

export function exportBlueprint(model, theme) {
    const checked = validateBlueprint(model)
    const metadata = JSON.stringify(checked).replace(
        /[\u007f-\uffff]/g,
        (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    )
    const bounds = trackPaintBounds(checked)
    const margin = 12
    const x = bounds ? Math.floor(bounds.minX - margin) : 0
    const y = bounds ? Math.floor(bounds.minY - margin) : 0
    const width = bounds ? Math.ceil(bounds.maxX + margin) - x : checked.viewport.width
    const height = bounds ? Math.ceil(bounds.maxY + margin) - y : checked.viewport.height
    const source = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="${SVG_NS}" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">
<title>${escapeXml(checked.name)}</title>
<metadata id="gams-track-blueprint">${escapeXml(metadata)}</metadata>
<rect${x || y ? ` x="${x}" y="${y}"` : ""} width="${width}" height="${height}" fill="#ffffff"/>
<g id="track-artwork">
${renderTrack(checked, undefined, undefined, theme)}
${renderFinishLine(checked, theme)}
</g>
</svg>\n`
    if (source.length > 8 * 1024 * 1024) throw new Error("Blueprint SVG exceeds the 8 MiB import limit")
    return source
}

export function importBlueprint(source, Parser = DOMParser) {
    if (typeof source !== "string" || source.length > 8 * 1024 * 1024)
        throw new Error("SVG must be text smaller than 8 MiB")
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error("SVG document types and entities are not supported")
    const xml = new Parser().parseFromString(source, "image/svg+xml")
    if (
        xml.querySelector("parsererror") ||
        xml.documentElement.localName !== "svg" ||
        xml.documentElement.namespaceURI !== SVG_NS
    )
        throw new Error("Invalid SVG document")
    const metadata = [...xml.documentElement.children].filter(
        (node) => node.localName === "metadata" && node.namespaceURI === SVG_NS && node.id === "gams-track-blueprint",
    )
    if (metadata.length !== 1) throw new Error("SVG must contain exactly one gams-track-blueprint metadata element")
    // Never mount imported SVG: only the validated model is used to render.
    return validateBlueprint(JSON.parse(metadata[0].textContent))
}
