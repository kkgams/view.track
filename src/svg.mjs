import {
    roadSurfacePath,
    segmentPath,
    trackPaintBounds,
    trackPath,
    trackRoadMesh,
    trackRoadWidths,
    trackSegments,
} from "./geometry.mjs"
import { isTrackPositionInBounds, isTrackThemeId, trackRoads, validateBlueprint } from "./model.mjs"

export function importTrackLine(source) {
    if (source.length > 2 * 1024 * 1024) throw new Error("Track line exceeds 2 MiB")
    const line = JSON.parse(source)
    if (line && Object.hasOwn(line, "branch")) {
        if (Object.hasOwn(line, "branches")) throw new Error("Use only one branch field")
        const { branch, ...rest } = line
        return validateTrackLine({ ...rest, branches: [branch] })
    }
    return validateTrackLine(line)
}

export function validateTrackLine(line) {
    if (line?.format !== "gams.track-line" || line.version !== 1)
        throw new Error("Expected a version 1 gams.track-line file")
    if (typeof line.name !== "string" || !line.name.trim() || line.name.length > 1000 ||
        typeof line.closed !== "boolean" || !Array.isArray(line.points) ||
        line.points.length < (line.closed ? 3 : 2) || line.points.length > 10000)
        throw new Error("Invalid track line name, closure, or point count")
    if (Object.hasOwn(line, "branch")) throw new Error("Track line branches must be an array")
    const ids = new Map()
    line.points.forEach((point, index) => {
        validateLinePoint(point, `line point ${index + 1}`)
        if (!Object.hasOwn(point, "id")) return
        if (typeof point.id !== "string" || !point.id.trim() || ids.has(point.id))
            throw new Error(`Invalid or duplicate line point ID at ${index + 1}`)
        ids.set(point.id, index)
    })
    if (Object.hasOwn(line, "branches")) {
        if (!Array.isArray(line.branches) || line.branches.length > 16)
            throw new Error("Expected an array of up to 16 branches")
        for (const [index, branch] of line.branches.entries()) {
            if (!line.closed || !["pass", "shortcut"].includes(branch?.kind) || !ids.has(branch.fork) || !ids.has(branch.merge) ||
                ids.get(branch.fork) >= ids.get(branch.merge) || !Array.isArray(branch.points) ||
                branch.points.length < 1 || branch.points.length > 256)
                throw new Error(`Branch ${index + 1}: expected ordered fork and merge IDs and 1–256 interior points`)
            branch.points.forEach((point, i) => validateLinePoint(point, `branch ${index + 1} point ${i + 1}`))
        }
    }
    return line
}

function validateLinePoint(point, label) {
    if (!point || !isTrackPositionInBounds(point.x, point.y) ||
        (Object.hasOwn(point, "heightM") && !Number.isFinite(point.heightM)) ||
        (Object.hasOwn(point, "speedMps") && (!Number.isFinite(point.speedMps) || point.speedMps < 0)))
        throw new Error(`Invalid track ${label}`)
}

export function passingBranchView(line, { fork, merge, points }) {
    return { closed: false, points: [line.points.find(p => p.id === fork), ...points, line.points.find(p => p.id === merge)] }
}

export function createPassingBranch(line, fork, merge) {
    const points = line.points.slice()
    const a = points[fork] = { ...points[fork], id: points[fork].id ?? crypto.randomUUID() }
    const b = points[merge] = { ...points[merge], id: points[merge].id ?? crypto.randomUUID() }
    const branches = line.branches ?? []
    const parallels = branches.filter(({ fork, merge }) => fork === a.id && merge === b.id).length
    const offset = (parallels % 2 === 0 ? 1 : -1) * (.06 + .02 * Math.floor(parallels / 2))
    const interior = [.25, .5, .75].map(t => {
        const point = interpolateLinePoint(a, b, t)
        const x = point.x - (b.y - a.y) * offset
        const y = point.y + (b.x - a.x) * offset
        return isTrackPositionInBounds(x, y) ? { ...point, x, y } : point
    })
    return validateTrackLine({ ...line, points, branches: [...branches,
        { kind: "pass", fork: a.id, merge: b.id, points: interior }] })
}

// Canvas selection indexes each owned waypoint once. Shared anchors live only in the main line.
export function trackLineWaypoints(line) {
    return [...line.points, ...(line.branches ?? []).flatMap(branch => branch.points)]
}

export function trackLineWaypointRoute(line, index) {
    if (!line || index < 0) return null
    let start = 0
    for (const [route, path] of [line, ...(line.branches ?? [])].entries()) {
        if (index < start + path.points.length) return { route, start, index: index - start, path }
        start += path.points.length
    }
    return null
}

export function mapTrackLineRoutes(line, map) {
    let start = line.points.length
    const points = map(line, 0).points
    const next = { ...line, points }
    if (line.branches) next.branches = line.branches.map(branch => {
        const updated = map(branch, start)
        start += branch.points.length
        return updated
    })
    return next
}

export function deleteTrackGraphWaypoints(line, indices) {
    if (!line || !indices.size) return line
    const next = mapTrackLineRoutes(line, (route, start) => ({
        ...route, points: route.points.filter((_, index) => !indices.has(start + index)),
    }))
    if (next.points.length < (next.closed ? 3 : 2)) return line
    if (next.branches) {
        next.branches = next.branches.filter(branch => branch.points.length > 0)
        const remainingIds = new Set(next.points.map(point => point.id))
        if (next.branches.some(branch => !remainingIds.has(branch.fork) || !remainingIds.has(branch.merge))) return line
    }
    return next
}

function interpolateLinePoint(a, b, t) {
    const point = { x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t }
    for (const key of ["heightM", "speedMps"])
        if (Object.hasOwn(a, key) && Object.hasOwn(b, key)) point[key] = a[key] * (1 - t) + b[key] * t
    return point
}

export function trackLineWithPoint(line, index, point) {
    return { ...line, points: line.points.map((current, i) => i === index ? point : current) }
}

export function insertTrackLinePoint(line, index, endpoint = null) {
    const a = line.points[index]
    const b = line.points[index + 1] ?? (line.closed ? line.points[0] : endpoint)
    if (!b || line.points.length === 10000) return line
    const point = interpolateLinePoint(a, b, .5)
    return { ...line, points: [...line.points.slice(0, index + 1), point, ...line.points.slice(index + 1)] }
}

export function insertTrackGraphWaypoint(line, position, tolerance) {
    const branches = line.branches ?? []
    const paths = [line, ...branches.map(branch => passingBranchView(line, branch))]
    let hit = null
    let best = tolerance * tolerance
    for (const [route, path] of paths.entries()) {
        if (route ? branches[route - 1].points.length >= 256 : line.points.length >= 10000) continue
        const count = path.points.length
        for (let i = 0; i < (path.closed ? count : count - 1); i++) {
            const a = path.points[i], b = path.points[(i + 1) % count]
            const dx = b.x - a.x, dy = b.y - a.y
            const t = ((position.x - a.x) * dx + (position.y - a.y) * dy) / (dx * dx + dy * dy)
            if (!(t > 0 && t < 1)) continue
            const point = interpolateLinePoint(a, b, t)
            const distance = (position.x - point.x) ** 2 + (position.y - point.y) ** 2
            if (distance > best) continue
            best = distance
            // The visual branch starts at its fork; the owned waypoint list does not.
            hit = { route, index: route ? i : i + 1, point }
        }
    }
    if (!hit) return null
    const target = hit.route ? branches[hit.route - 1] : line
    let selected
    const graph = mapTrackLineRoutes(line, (route, start) => {
        if (route !== target) return route
        selected = start + hit.index
        return { ...route, points: [...route.points.slice(0, hit.index), hit.point, ...route.points.slice(hit.index)] }
    })
    return { graph, selected }
}

export function renderTrackLine(line, color = "#ffcf66") {
    const path = line.points.map(({ x, y }) => `${x} ${y}`).join(" L ")
    const { x, y } = line.points[0]
    return `<g pointer-events="none" aria-hidden="true">
<path d="M ${path}${line.closed ? " Z" : ""}" fill="none" stroke="#121c28" stroke-width="6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
<path d="M ${path}${line.closed ? " Z" : ""}" fill="none" stroke="${color}" stroke-width="3" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
<path d="M ${x} ${y} h 0" stroke="${color}" stroke-width="9" vector-effect="non-scaling-stroke" stroke-linecap="round"/>
</g>`
}

export function validateTrackDocument(model) {
    const value = validateBlueprint(model)
    if (Object.hasOwn(value, "drivingGraph")) validateTrackLine(value.drivingGraph)
    if (!Object.hasOwn(value, "checkpoints")) return value
    if (!Array.isArray(value.checkpoints) || value.checkpoints.length > 64)
        throw new Error("Expected an ordered array of up to 64 checkpoints")
    value.checkpoints.forEach((cp, index) => {
        if (!cp || !isTrackPositionInBounds(cp.x, cp.y) || !Number.isFinite(cp.heightM) ||
            Math.abs(cp.heightM) > 10000 || !Number.isFinite(cp.radius) || cp.radius <= 0 || cp.radius > 100000)
            throw new Error(`Invalid checkpoint ${index + 1}: expected x, y, heightM and positive radius`)
    })
    return value
}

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

const THEME_COLORS = ["roadColor", "edgeColor", "outlineColor", "centerlineColor", "finishColor", "finishOutlineColor"]

export function loadTrackThemes(config) {
    if (!Object.hasOwn(config, "themes")) return new Map([["default", { name: "Default" }]])
    const { themes } = config
    if (!themes || typeof themes !== "object" || Array.isArray(themes) || !Object.keys(themes).length)
        throw new Error("view.track themes must be a nonempty object")
    return new Map(Object.entries(themes).map(([id, theme]) => {
        if (!isTrackThemeId(id) || typeof theme?.name !== "string" || !theme.name.trim())
            throw new Error(`Invalid track theme: ${id}`)
        const colors = Object.fromEntries(THEME_COLORS.map((key) => {
            const color = theme.colors?.[key]
            if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))
                throw new Error(`Theme ${id} requires a hex ${key}`)
            return [key, color]
        }))
        return [id, { name: theme.name, colors }]
    }))
}

export function resolveTrackTheme(themes, themeId) {
    // Legacy files without a theme adopt the first project theme on open.
    const id = themeId ?? themes.keys().next().value
    if (!themes.has(id)) throw new Error(`Unknown track theme “${id}”`)
    return id
}

export function renderTrack(model, id = "track-centerline", simpleColor = "#263b50", theme) {
    const style = { ...model.rendering, ...theme?.colors }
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
            ? [use(theme?.colors?.centerlineColor ?? simpleColor, 12)]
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
    const finish = theme?.colors?.finishColor ?? "#ffffff"
    const outline = theme?.colors?.finishOutlineColor ?? "#15202b"
    const half = width / 2
    const size = Math.max(3, width / 6)
    return `<g data-element="finish-line" transform="translate(${point.x} ${point.y}) rotate(${angle})" pointer-events="none"><title>Finish line</title><line y1="${-half}" y2="${half}" stroke="${outline}" stroke-width="${size + 2}"/><line y1="${-half}" y2="${half}" stroke="${finish}" stroke-width="${size}"/>${segment ? `<polyline points="${size},${-size} ${size * 2},0 ${size},${size}" fill="none" stroke="${finish}" stroke-width="2"/>` : ""}</g>`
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
    for (const label of svg.querySelectorAll('[data-element="point-elevation"], [data-element="cp-handle"]'))
        label.setAttribute("transform", `scale(${1 / scale})`)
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
    const checked = validateTrackDocument(model)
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
    return validateTrackDocument(JSON.parse(metadata[0].textContent))
}
