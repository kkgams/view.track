import { runtime, unwrap } from "/core/runtime.js"
import { registerViewPlugin, unregisterViewPlugin, viewOk } from "/util/view-plugin.js"

export class ViewTrack extends HTMLElement {
    constructor() {
        super()
        const model = createBlueprint()
        this.history = new TrackHistory(model, { path: "", saved: JSON.stringify(model) })
        this.selected = new Set()
        this.selectedSegment = null
        this.selectedStyle = null
        this.preview = false
        this.mode = "track"
        this.lineOverlay = null
        this.lineSelection = new Set()
        this.lineTool = "select"
        this.cpOverlay = null
        this.cpSelected = -1
        this.cpTool = "draw"
        this.tool = "draw"
        this.spacePressed = false
        this.camera = { x: 0, y: 0, width: model.viewport.width, height: model.viewport.height }
        this.busy = false
        this.drag = null
        this.controls = []
        this.centerlineId = `track-centerline-${crypto.randomUUID()}`
        this.resizeObserver = new ResizeObserver((entries) => {
            if (
                this.isConnected &&
                entries.some((entry) => entry.contentRect.width > 0 && entry.contentRect.height > 0)
            )
                this.renderViewport()
        })
    }

    get path() {
        return this.history.context.path
    }
    set path(path) {
        this.history.context.path = path
    }
    get saved() {
        return this.history.context.saved
    }
    set saved(saved) {
        this.history.context.saved = saved
    }

    connectedCallback() {
        const initialSource = this.getAttribute("data-source")
        const lineSource = this.getAttribute("data-line-source")
        const cpSource = this.getAttribute("data-cp-source")
        this.style.display = "contents"
        this.abort = new AbortController()
        this.innerHTML = `<svg xmlns="${SVG_NS}" width="100%" height="100%" viewBox="0 0 1200 800" tabindex="0" role="img" aria-label="Track editor. Add points on or outside the road, connect ends, or select points and segments. Shift-click extends selection. Hold Space to pan."></svg>
<aside><div role="tablist" aria-label="Track editor mode">
<button type="button" role="tab" data-mode="track" id="${this.centerlineId}-tab-track" aria-controls="${this.centerlineId}-panel-track" aria-selected="true">Track</button>
<button type="button" role="tab" data-mode="lines" id="${this.centerlineId}-tab-lines" aria-controls="${this.centerlineId}-panel-lines" aria-selected="false" tabindex="-1">Lines</button>
<button type="button" role="tab" data-mode="cp" id="${this.centerlineId}-tab-cp" aria-controls="${this.centerlineId}-panel-cp" aria-selected="false" tabindex="-1">CP</button>
</div>
<div role="tabpanel" id="${this.centerlineId}-panel-cp" aria-labelledby="${this.centerlineId}-tab-cp" data-element="cp-controls" hidden>
<p data-element="cp-name"></p>
<fieldset data-element="cp-point-controls" disabled><legend>Checkpoint</legend>
<label>Height (m) <input data-cp-field="heightM" type="number" step="any" min="-10000" max="10000" required></label>
<label>Radius (map units) <input data-cp-field="radius" type="number" step="any" min="0" max="100000" required></label>
<p data-element="cp-radius-metres" hidden></p>
<button type="button" data-element="cp-earlier">Move earlier</button>
<button type="button" data-element="cp-later">Move later</button>
</fieldset></div>
<div role="tabpanel" id="${this.centerlineId}-panel-lines" aria-labelledby="${this.centerlineId}-tab-lines" data-element="line-controls" hidden>
<p data-element="line-name"></p>
<fieldset><legend>Passing branches</legend>
<button type="button" data-element="create-branch">Create passing branch</button>
<p>Select two main-line waypoints to create a branch. Delete all of a branch’s interior waypoints to remove it.</p>
</fieldset><fieldset data-element="line-point-controls" disabled><legend>Waypoint</legend>
<label>X <input data-line-field="x" type="number" step="any" min="-100000" max="100000" required></label>
<label>Y <input data-line-field="y" type="number" step="any" min="-100000" max="100000" required></label>
<label>Height (m) <input data-line-field="heightM" type="number" step="any"></label>
<label>Speed (m/s) <input data-line-field="speedMps" type="number" step="any" min="0"></label>
<button type="button" data-element="insert-line-point">Insert after</button>
</fieldset></div>
<div role="tabpanel" id="${this.centerlineId}-panel-track" aria-labelledby="${this.centerlineId}-tab-track" data-element="track-controls"><fieldset><legend>Theme</legend>
<select data-element="theme-picker" aria-label="Theme" disabled></select>
</fieldset><fieldset><legend>Road styles</legend>
<table class="compact-actions" aria-label="Road styles"><thead><tr><th scope="col">Name</th><th scope="col">Used</th><th scope="col">Action</th></tr></thead><tbody data-element="road-styles"></tbody></table>
<button type="button" data-element="add-style">Add road style</button>
</fieldset><form autocomplete="off">
<fieldset data-element="style-properties" disabled><legend>Style properties</legend>
<label>Name <input data-element="style-name" type="text" maxlength="100" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></label>
<label>Road color <input data-element="style-color" type="text" maxlength="7" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></label>
<label>Road width <input data-element="style-width" type="number" min="1" max="200" step="any" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></label>
</fieldset>
<fieldset><legend>Blueprint</legend><label>Name <input data-field="name" type="text" maxlength="1000" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></label>
</fieldset>
<fieldset><legend>Point</legend>
<label>Elevation (m) <input data-field="elevationM" type="number" min="0" max="1000" step="any"></label>
</fieldset>
<fieldset data-element="segment-inspector"><legend>Segment</legend>
<label>Selected segment <select data-element="segment-picker" aria-label="Selected segment"></select></label>
<label>Shape <select data-element="segment-shape"><option value="straight">Straight</option><option value="curve">Curved</option></select></label>
<label>Road style <select data-element="segment-style"></select></label>
<label>Start handle X <input data-handle="start" data-axis="x" type="number" step="any"></label>
<label>Start handle Y <input data-handle="start" data-axis="y" type="number" step="any"></label>
<label>End handle X <input data-handle="end" data-axis="x" type="number" step="any"></label>
<label>End handle Y <input data-handle="end" data-axis="y" type="number" step="any"></label>
<button type="button" data-element="reset-handles">Reset curve handles</button>
</fieldset>
<fieldset><legend>Grid</legend><label><input data-field="grid" type="checkbox"> Show grid</label>
<label><input data-field="snap" type="checkbox"> Snap to grid</label>
<label>Grid size <input data-field="gridSize" type="number" min="5" max="200" step="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></label></fieldset>
</form></div></aside><footer><output aria-live="polite"></output></footer>`
        this.svg = this.querySelector("svg")
        this.status = this.querySelector("output")
        const element = (name) => this.querySelector(`[data-element="${name}"]`)
        const listenControl = (target, type, action) => target.addEventListener(type, action, { signal: this.abort.signal })
        this.modeTabs = [...this.querySelectorAll('[role="tab"]')]
        this.trackControls = element("track-controls")
        this.lineControls = element("line-controls")
        this.cpControls = element("cp-controls")
        this.cpPointControls = element("cp-point-controls")
        this.cpName = element("cp-name")
        this.cpRadiusMetres = element("cp-radius-metres")
        this.cpEarlier = element("cp-earlier")
        this.cpLater = element("cp-later")
        this.cpFields = [...this.querySelectorAll("[data-cp-field]")]
        for (const field of this.cpFields) listenControl(field, "change", () => this.changeCheckpoint(field))
        listenControl(this.cpEarlier, "click", () => this.reorderCheckpoint(-1))
        listenControl(this.cpLater, "click", () => this.reorderCheckpoint(1))
        this.linePointControls = element("line-point-controls")
        this.lineName = element("line-name")
        this.createBranchButton = element("create-branch")
        this.insertLinePointButton = element("insert-line-point")
        this.lineFields = [...this.querySelectorAll("[data-line-field]")]
        for (const [index, tab] of this.modeTabs.entries()) {
            listenControl(tab, "click", () => this.setMode(tab.dataset.mode))
            listenControl(tab, "keydown", (event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
                event.preventDefault()
                const count = this.modeTabs.length
                const next = this.modeTabs[event.key === "Home" ? 0 : event.key === "End" ? count - 1 :
                    (index + (event.key === "ArrowLeft" ? count - 1 : 1)) % count]
                this.setMode(next.dataset.mode)
                next.focus()
            })
        }
        listenControl(this.createBranchButton, "click", () => this.createBranch())
        listenControl(this.insertLinePointButton, "click", () => this.insertLinePoint())
        for (const field of this.lineFields) listenControl(field, "change", () => this.changeLinePoint(field))
        this.fields = [...this.querySelectorAll("[data-field]")]
        this.themePicker = this.querySelector('[data-element="theme-picker"]')
        this.themePicker.addEventListener("change", () => this.changeTheme(), { signal: this.abort.signal })
        this.querySelector("form").addEventListener("submit", (event) => event.preventDefault(), {
            signal: this.abort.signal,
        })
        for (const field of this.fields)
            field.addEventListener("change", () => this.changeField(field), { signal: this.abort.signal })
        this.segmentPicker = this.querySelector('[data-element="segment-picker"]')
        this.segmentShape = this.querySelector('[data-element="segment-shape"]')
        this.segmentStyle = this.querySelector('[data-element="segment-style"]')
        this.styleRows = this.querySelector('[data-element="road-styles"]')
        this.styleProperties = this.querySelector('[data-element="style-properties"]')
        this.styleName = this.querySelector('[data-element="style-name"]')
        this.styleColor = this.querySelector('[data-element="style-color"]')
        this.styleWidth = this.querySelector('[data-element="style-width"]')
        this.stylePropertiesId = null
        for (const field of [this.styleName, this.styleColor, this.styleWidth])
            field.addEventListener("change", () => this.changeStyle(field), { signal: this.abort.signal })
        this.styleRows.addEventListener(
            "click",
            (event) => {
                if (this.busy || event.target.closest("button")) return
                const row = event.target.closest("tr[data-style-id]")
                if (row) this.selectStyle(row.dataset.styleId, true)
            },
            { signal: this.abort.signal },
        )
        this.styleRows.addEventListener("keydown", (event) => this.styleKeyDown(event), { signal: this.abort.signal })
        this.styleEditors = new Map()
        this.styleChoices = null
        this.segmentChoices = null
        this.addStyleButton = this.querySelector('[data-element="add-style"]')
        this.addStyleButton.addEventListener("click", () => this.addStyle(), { signal: this.abort.signal })
        this.handleFields = [...this.querySelectorAll("[data-handle]")]
        this.resetHandles = this.querySelector('[data-element="reset-handles"]')
        for (const field of this.handleFields) {
            for (const attribute of ["autocomplete", "autocorrect", "autocapitalize"])
                field.setAttribute(attribute, "off")
            field.spellcheck = false
            field.addEventListener("change", () => this.changeHandle(field), { signal: this.abort.signal })
        }
        this.segmentPicker.addEventListener(
            "change",
            () => {
                if (this.busy || this.preview) return
                this.cancelDrag()
                this.selected.clear()
                this.selectedSegment = this.segmentPicker.value || null
                this.render()
            },
            { signal: this.abort.signal },
        )
        this.segmentShape.addEventListener("change", () => this.changeSegment(false), { signal: this.abort.signal })
        this.segmentStyle.addEventListener("change", () => this.changeSegmentStyle(), { signal: this.abort.signal })
        this.resetHandles.addEventListener("click", () => this.changeSegment(true), { signal: this.abort.signal })
        this.mountControls()
        const listen = (type, method) =>
            this.svg.addEventListener(type, (event) => this[method](event), { signal: this.abort.signal })
        listen("pointerdown", "pointerDown")
        listen("pointermove", "pointerMove")
        listen("pointerup", "pointerUp")
        listen("pointercancel", "pointerCancel")
        listen("lostpointercapture", "pointerCancel")
        listen("keydown", "keyDown")
        listen("keyup", "keyUp")
        listen("blur", "loseFocus")
        this.svg.addEventListener("wheel", (event) => this.wheel(event), { passive: false, signal: this.abort.signal })
        window.addEventListener("blur", () => this.loseFocus(), { signal: this.abort.signal })
        const methods = {}
        for (const method of [
            "open",
            "save",
            "saveAs",
            "undo",
            "redo",
            "deleteSelected",
            "clearSelection",
            "zoomIn",
            "zoomOut",
            "zoomFit",
        ]) {
            methods[method] = async (input) => viewOk(await this.perform(() => this[method](input)))
        }
        for (const [index, tool] of ["select", "draw"].entries())
            methods[`tool_${index + 1}`] = () => viewOk(this.setTool(tool))
        registerViewPlugin(this, methods)
        const source = this.getAttribute("data-source") || initialSource
        this.busy = true
        void this.initializeThemes(source, lineSource, this.abort.signal, cpSource)
    }

    disconnectedCallback() {
        this.cancelDrag()
        this.abort.abort()
        this.resizeObserver.disconnect()
        for (const group of this.controls) group.remove()
        this.controls = []
        void unregisterViewPlugin(this)
    }

    mountControls() {
        const groups = [
            [
                "file-actions",
                [
                    ["open", "Open SVG", "folder_open", "track"],
                    ["openLine", "Import line…", "folder_open", "lines"],
                    ["openCheckpoints", "Open checkpoints", "folder_open", "cp"],
                    ["save", "Save", "save"],
                    ["saveAs", "Save as", "save_as"],
                    ["download", "Download SVG", "download", "track"],
                ],
            ],
            [
                "tool-actions",
                [
                    ["select", "Select points or segments", "select_all"],
                    ["draw", "Add point", "edit"],
                    ["splitSelected", "Split road at selected point", "content_cut", "track"],
                    ["setSelectedFinish", "Set selected point as finish line", "flag", "track"],
                    ["deleteSelected", "Delete selected points", "delete"],
                ],
            ],
            [
                "edit-actions",
                [
                    ["undo", "Undo", "undo"],
                    ["redo", "Redo", "redo"],
                ],
            ],
            [
                "view-actions",
                [
                    ["zoomIn", "Zoom in", "zoom_in"],
                    ["zoomFit", "Fit track", "fit_screen"],
                    ["zoomOut", "Zoom out", "zoom_out"],
                    ["preview", "Preview", "visibility"],
                ],
            ],
        ]
        const toolbar = document.createElement("div")
        toolbar.slot = "header-controls"
        for (const [name, actions] of groups) {
            const group = document.createElement("div")
            group.setAttribute("role", "buttongroup")
            group.dataset.element = name
            for (const [action, label, symbol, mode] of actions) {
                const button = document.createElement("button")
                button.type = "button"
                button.setAttribute("aria-label", label)
                button.dataset.action = action
                if (mode) button.dataset.mode = mode
                const icon = document.createElement("i")
                icon.setAttribute("aria-hidden", "true")
                icon.textContent = symbol
                button.append(icon)
                if (action === "save") button.classList.add("accent")
                if (action === "deleteSelected") button.classList.add("danger")
                button.addEventListener(
                    "pointerenter",
                    () => {
                        const rect = button.getBoundingClientRect()
                        void runtime
                            .call("ui.tooltip.tip", {
                                content: button.getAttribute("aria-label"),
                                anchor: { kind: "aabb", x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                            })
                            .then((result) => unwrap(result))
                    },
                    { signal: this.abort.signal },
                )
                button.addEventListener(
                    "click",
                    () => {
                        if (["draw", "select"].includes(action)) {
                            this.setTool(action)
                            return
                        }
                        if (action === "splitSelected" || action === "setSelectedFinish") {
                            this[action]()
                            return
                        }
                        if (action === "preview") {
                            this.togglePreview()
                            return
                        }
                        void this.perform(() => this[action]())
                    },
                    { signal: this.abort.signal },
                )
                group.append(button)
            }
            toolbar.append(group)
        }
        this.parentElement.append(toolbar)
        this.controls.push(toolbar)
    }

    async perform(action) {
        if (this.busy) return { err: "A track file operation is already in progress" }
        this.cancelDrag()
        this.busy = true
        this.render()
        let result
        try {
            result = await action()
        } catch (error) {
            console.error("Track editor:", error)
            this.status.textContent = `Error: ${error.message}`
            this.status.className = "danger"
            return { err: error.message }
        } finally {
            this.busy = false
            this.updateControls()
        }
        this.render()
        return result
    }

    async initializeThemes(source, lineSource, signal, cpSource) {
        try {
            const themes = loadTrackThemes(this.viewConfig?.config ?? {})
            if (signal.aborted) return
            this.themes = themes
            this.themePicker.innerHTML = [...themes]
                .map(([id, { name }]) => `<option value="${id}">${escapeXml(name)}</option>`)
                .join("")
            this.busy = false
            this.render()
            this.resizeObserver.observe(this.svg)
            if (source || lineSource || cpSource) await this.perform(async () => {
                if (source && source !== this.path) await this.open(source)
                if (lineSource && !this.lineDocument) await this.openLine(lineSource)
                if (cpSource && !this.cpDocument) await this.openCheckpoints(cpSource)
            })
        } catch (error) {
            if (signal.aborted) return
            this.busy = true
            this.status.textContent = `Error: ${error.message}`
            this.status.className = "danger"
        }
    }

    changeTheme() {
        if (this.busy) return
        this.cancelDrag()
        const themeId = resolveTrackTheme(this.themes, this.themePicker.value)
        this.history.commit({ ...this.history.model, themeId })
        this.render()
    }

    currentTheme(model = this.history.model) {
        return this.themes.get(resolveTrackTheme(this.themes, model.themeId))
    }

    changeField(field) {
        if (this.busy || this.preview) return
        this.cancelDrag()
        const next = structuredClone(this.history.model)
        const key = field.dataset.field
        if (key === "name") next.name = field.value
        else if (key === "elevationM") {
            if (this.selected.size !== 1) return
            next.points.find((point) => this.selected.has(point.id)).elevationM =
                field.value === "" ? NaN : Number(field.value)
        } else {
            next.settings[key] =
                field.type === "checkbox"
                    ? field.checked
                    : field.type === "number"
                      ? field.value === ""
                          ? NaN
                          : Number(field.value)
                      : field.value
        }
        try {
            this.history.commit(next)
            this.render()
        } catch (error) {
            field.setCustomValidity(error.message)
            field.reportValidity()
            field.setCustomValidity("")
            this.render()
        }
    }

    changeSegment(reset) {
        if (this.busy || this.preview || !this.selectedSegment) return
        this.cancelDrag()
        const model = this.history.model
        this.history.commit(
            reset
                ? resetTrackHandles(model, this.selectedSegment)
                : editTrackSegment(model, this.selectedSegment, this.segmentShape.value),
        )
        this.render()
    }

    changeSegmentStyle() {
        if (this.busy || !this.selectedSegment) return
        this.cancelDrag()
        this.history.commit(
            setTrackSegmentStyle(this.history.model, this.selectedSegment, this.segmentStyle.value || null),
        )
        this.render()
    }

    selectStyle(id, focus = false) {
        if (this.busy) return
        if (!this.history.model.styles.some((style) => style.id === id)) throw new Error("Missing road style")
        this.cancelDrag()
        this.selectedStyle = id
        this.render()
        if (focus) this.styleEditors.get(id).row.focus()
    }

    styleKeyDown(event) {
        const row = event.target.closest("tr[data-style-id]")
        if (!row || this.busy || event.target.closest("button")) return
        const styles = this.history.model.styles
        const index = styles.findIndex((style) => style.id === row.dataset.styleId)
        if (index < 0) throw new Error("Missing road style")
        const destinations = {
            ArrowUp: index - 1,
            ArrowDown: index + 1,
            Home: 0,
            End: styles.length - 1,
            Enter: index,
            " ": index,
        }
        if (!Object.hasOwn(destinations, event.key)) return
        event.preventDefault()
        event.stopPropagation()
        const target = Math.max(0, Math.min(styles.length - 1, destinations[event.key]))
        this.selectStyle(styles[target].id, true)
    }

    addStyle() {
        if (this.busy) return
        this.cancelDrag()
        this.history.commit(addTrackStyle(this.history.model))
        this.selectedStyle = this.history.model.styles.at(-1).id
        this.render()
        this.styleName.focus()
        this.styleName.select()
    }

    changeStyle(field) {
        if (this.busy || this.selectedStyle === null) return
        this.cancelDrag()
        try {
            this.history.commit(
                updateTrackStyle(
                    this.history.model,
                    this.selectedStyle,
                    this.styleName.value,
                    this.styleColor.value,
                    this.styleWidth.value === "" ? NaN : Number(this.styleWidth.value),
                ),
            )
        } catch (error) {
            field.setCustomValidity(error.message)
            field.reportValidity()
            field.setCustomValidity("")
            return
        }
        this.render()
    }

    deleteStyle(id, focus = false) {
        if (this.busy) return
        this.cancelDrag()
        const index = this.history.model.styles.findIndex((style) => style.id === id)
        this.history.commit(removeTrackStyle(this.history.model, id))
        const styles = this.history.model.styles
        if (this.selectedStyle === id)
            this.selectedStyle = styles.length ? styles[Math.min(index, styles.length - 1)].id : null
        this.render()
        if (focus) {
            if (this.selectedStyle !== null) this.styleEditors.get(this.selectedStyle).row.focus()
            else this.addStyleButton.focus()
        }
    }

    updateStyleControls(model) {
        if (!model.styles.some((style) => style.id === this.selectedStyle))
            this.selectedStyle = model.styles.length ? model.styles[0].id : null
        const ids = new Set(model.styles.map((style) => style.id))
        for (const [id, editors] of this.styleEditors)
            if (!ids.has(id)) {
                editors.row.remove()
                this.styleEditors.delete(id)
            }
        const usage = new Map()
        for (const segment of model.segments)
            if (segment.styleId !== null) usage.set(segment.styleId, (usage.get(segment.styleId) || 0) + 1)
        for (const [index, style] of model.styles.entries()) {
            let editors = this.styleEditors.get(style.id)
            if (!editors) {
                const row = document.createElement("tr")
                row.dataset.styleId = style.id
                const name = document.createElement("td")
                row.append(name)
                const used = document.createElement("td")
                const actions = document.createElement("td")
                const remove = document.createElement("button")
                remove.type = "button"
                const icon = document.createElement("i")
                icon.setAttribute("aria-hidden", "true")
                icon.textContent = "delete"
                remove.append(icon)
                remove.addEventListener(
                    "click",
                    (event) => {
                        event.stopPropagation()
                        this.deleteStyle(style.id, row.contains(document.activeElement))
                    },
                    { signal: this.abort.signal },
                )
                actions.append(remove)
                row.append(used, actions)
                this.styleRows.append(row)
                editors = { row, name, used, remove }
                this.styleEditors.set(style.id, editors)
            }
            if (this.styleRows.children[index] !== editors.row)
                this.styleRows.insertBefore(editors.row, this.styleRows.children[index] || null)
            const count = usage.get(style.id) || 0
            editors.name.textContent = style.name
            editors.row.setAttribute("aria-selected", String(style.id === this.selectedStyle))
            editors.row.setAttribute("aria-disabled", String(this.busy))
            editors.row.tabIndex = !this.busy && style.id === this.selectedStyle ? 0 : -1
            editors.used.textContent = String(count)
            editors.remove.disabled = this.busy || count > 0
            editors.remove.setAttribute("aria-label", `Delete road style ${style.name}`)
        }
        const selected = model.styles.find((style) => style.id === this.selectedStyle)
        this.styleProperties.disabled = this.busy || !selected
        for (const [field, value] of [
            [this.styleName, selected ? selected.name : ""],
            [this.styleColor, selected ? selected.roadColor : ""],
            [this.styleWidth, selected ? selected.roadWidth : ""],
        ]) {
            if (field !== document.activeElement || this.busy || this.stylePropertiesId !== this.selectedStyle)
                field.value = value
        }
        this.stylePropertiesId = this.selectedStyle
        this.addStyleButton.disabled = this.busy || model.styles.length >= 256
        const choices = [["", "Track default"], ...model.styles.map((style) => [style.id, style.name])]
        if (JSON.stringify(choices) !== this.styleChoices) {
            this.segmentStyle.replaceChildren(
                ...choices.map(([value, label]) => {
                    const option = document.createElement("option")
                    option.value = value
                    option.textContent = label
                    return option
                }),
            )
            this.styleChoices = JSON.stringify(choices)
        }
    }

    changeHandle(field) {
        if (this.busy || this.preview || !this.selectedSegment) return
        this.cancelDrag()
        const model = this.history.model
        const segment = trackSegments(model).find((segment) => segment.id === this.selectedSegment)
        if (segment?.shape !== "curve") throw new Error("No curved segment selected")
        const position = { ...(field.dataset.handle === "start" ? segment.c : segment.d) }
        position[field.dataset.axis] = field.value === "" ? NaN : Number(field.value)
        if (!Number.isFinite(position[field.dataset.axis])) {
            field.setCustomValidity("Enter a finite handle coordinate")
            field.reportValidity()
            field.setCustomValidity("")
        } else this.history.commit(moveTrackHandle(model, segment.id, field.dataset.handle, position))
        const updated = trackSegments(this.history.model).find((candidate) => candidate.id === segment.id)
        field.value = (field.dataset.handle === "start" ? updated.c : updated.d)[field.dataset.axis]
        this.render()
    }

    updateSegmentControls(model) {
        const segments = trackSegments(model)
        const segment = segments.find((segment) => segment.id === this.selectedSegment)
        if (!segment) this.selectedSegment = null
        const choices = [
            ["", "No segment selected"],
            ...segments.map((segment) => [segment.id, `Segment ${segment.index + 1}`]),
        ]
        // Keep the select mounted while inspector focus changes.
        if (JSON.stringify(choices) !== this.segmentChoices) {
            this.segmentPicker.replaceChildren(
                ...choices.map(([value, label]) => {
                    const option = document.createElement("option")
                    option.value = value
                    option.textContent = label
                    return option
                }),
            )
            this.segmentChoices = JSON.stringify(choices)
        }
        this.segmentPicker.value = this.selectedSegment || ""
        this.segmentPicker.disabled = this.busy || this.preview || !segments.length
        this.segmentShape.disabled = this.busy || this.preview || !segment
        this.segmentShape.value = segment ? segment.shape : "curve"
        const curved = segment && segment.shape === "curve"
        for (const field of this.handleFields) {
            field.disabled = this.busy || this.preview || !curved
            if (field === document.activeElement && !this.busy) continue
            field.value = curved ? (field.dataset.handle === "start" ? segment.c : segment.d)[field.dataset.axis] : ""
        }
        const record = model.segments.find((record) => record.id === this.selectedSegment)
        this.segmentStyle.disabled = this.busy || !record
        this.segmentStyle.value = record && record.styleId !== null ? record.styleId : ""
        this.resetHandles.disabled = this.busy || this.preview || !curved || record.handles === null
    }

    activeRoad(model = this.history.model) {
        const segment = model.segments.find((segment) => segment.id === this.selectedSegment)
        if (segment) {
            const road = model.roads.find((road) => road.pointIds.includes(segment.from))
            if (!road) throw new Error("Segment has no road")
            return road
        }
        const roads = model.roads.filter((road) => road.pointIds.some((id) => this.selected.has(id)))
        if (roads.length === 1) return roads[0]
        return roads.length === 0 && this.selected.size === 0 && model.roads.length === 1 ? model.roads[0] : null
    }

    get lineDocument() {
        return this.lineOverlay?.path === this.path ? this.lineOverlay : null
    }

    get lineDirty() {
        const doc = this.lineDocument
        return doc !== null && JSON.stringify(doc.history.model) !== doc.saved
    }

    get linePoint() {
        return this.lineSelection.size === 1 ? this.lineSelection.values().next().value : -1
    }

    get activeGraph() {
        return this.drag?.kind === "line" ? this.drag.draft : this.lineDocument?.history.model
    }

    get cpDocument() {
        return this.cpOverlay?.path === this.path ? this.cpOverlay : null
    }

    get cpDirty() {
        const doc = this.cpDocument
        return doc !== null && JSON.stringify(doc.history.model) !== doc.saved
    }

    get activeCheckpoints() {
        return (this.drag?.kind === "cp" ? this.drag.draft : this.cpDocument?.history.model)?.checkpoints ?? []
    }

    get activeTool() {
        return this.mode === "cp" ? this.cpTool : this.mode === "lines" ? this.lineTool : this.tool
    }

    updateControls() {
        const editingLine = this.mode === "lines"
        const editingCP = this.mode === "cp"
        const history = editingCP ? this.cpDocument?.history : editingLine ? this.lineDocument?.history : this.history
        const line = editingLine ? this.activeGraph : null
        const selected = trackLineWaypointRoute(line, this.linePoint)
        const waypoint = selected?.path.points[selected.index]
        for (const tab of this.modeTabs) {
            const active = tab.dataset.mode === this.mode
            tab.setAttribute("aria-selected", String(active))
            tab.tabIndex = active ? 0 : -1
            tab.disabled = this.busy
        }
        this.trackControls.hidden = editingLine || editingCP
        this.lineControls.hidden = !editingLine
        this.cpControls.hidden = !editingCP
        const checkpoints = this.activeCheckpoints
        const cp = editingCP ? checkpoints[this.cpSelected] : null
        this.cpName.textContent = `${checkpoints.length} checkpoints${cp ? ` · CP ${this.cpSelected + 1}` : ""}${this.cpDirty ? " · Unsaved" : ""}`
        this.cpPointControls.disabled = this.busy || this.preview || !cp
        const worldScale = this.history.model.metresPerUnit
        this.cpRadiusMetres.hidden = !cp || !(worldScale > 0)
        if (!this.cpRadiusMetres.hidden) this.cpRadiusMetres.textContent = `${(cp.radius * worldScale).toFixed(2)} m in world units`
        this.cpEarlier.disabled = this.cpSelected <= 0
        this.cpLater.disabled = this.cpSelected < 0 || this.cpSelected >= checkpoints.length - 1
        for (const field of this.cpFields)
            if (field !== document.activeElement) field.value = cp?.[field.dataset.cpField] ?? ""
        const branchCount = line?.branches?.length ?? 0
        this.lineName.textContent = line ? `${line.name} · ${line.points.length} points${branchCount ? ` · ${branchCount} ${branchCount === 1 ? "branch" : "branches"}` : ""}${this.lineDirty ? " · Unsaved" : ""}` : ""
        this.createBranchButton.disabled = this.busy || this.preview || !line?.closed || branchCount >= 16 ||
            this.lineSelection.size !== 2 || [...this.lineSelection].some(i => i >= line.points.length)
        this.linePointControls.disabled = this.busy || this.preview || !waypoint
        for (const field of this.lineFields)
            if (field !== document.activeElement) field.value = waypoint?.[field.dataset.lineField] ?? ""
        this.insertLinePointButton.disabled = !selected || selected.path.points.length >= (selected.route ? 256 : 10000) ||
            (!selected.route && !line.closed && selected.index === line.points.length - 1)
        const canDeleteLinePoints = deleteTrackGraphWaypoints(line, this.lineSelection) !== line
        const model = this.drag && this.drag.kind === "handle" ? this.drag.draft : this.history.model
        this.themePicker.value = resolveTrackTheme(this.themes, model.themeId)
        this.themePicker.disabled = this.busy
        this.updateStyleControls(model)
        this.updateSegmentControls(model)
        const point = this.selected.size === 1 ? model.points.find(({id}) => this.selected.has(id)) : undefined
        for (const field of this.fields) {
            const key = field.dataset.field
            field.disabled = this.busy || this.preview || (key === "elevationM" && !point)
            const value = key === "elevationM" ? (point ? point.elevationM ?? 0 : "") :
                key === "name" ? model.name : model.settings[key]
            // Camera/resize renders must not overwrite an inspector edit awaiting change/blur.
            if (field === document.activeElement && !this.busy) continue
            if (field.type === "checkbox") field.checked = value
            else field.value = value
        }
        for (const group of this.controls)
            for (const button of group.querySelectorAll("button")) {
                const action = button.dataset.action
                const hidden = button.dataset.mode && button.dataset.mode !== this.mode
                button.style.display = hidden ? "none" : ""
                button.disabled =
                    this.busy || hidden ||
                    (action === "openLine" && this.lineDirty) ||
                    (action === "openCheckpoints" && this.cpDirty) ||
                    (editingCP && ["save", "saveAs"].includes(action) && !history) ||
                    (editingLine && ["save", "saveAs", "select", "draw"].includes(action) && !history) ||
                    (this.preview &&
                        ["draw", "select", "splitSelected", "setSelectedFinish", "deleteSelected"].includes(action)) ||
                    (["splitSelected", "setSelectedFinish"].includes(action) && this.selected.size !== 1) ||
                    (action === "deleteSelected" && (editingCP ? !cp : editingLine ? !canDeleteLinePoints : this.selected.size === 0)) ||
                    (action === "undo" && !history?.past.length) ||
                    (action === "redo" && !history?.future.length)
                const noun = editingCP ? "checkpoints" : editingLine ? "line" : ""
                if (action === "save" || action === "saveAs") button.setAttribute("aria-label",
                    `Save${noun ? ` ${noun}` : ""}${action === "saveAs" ? " as" : ""}`)
                if (action === "deleteSelected") button.setAttribute("aria-label", editingCP ? "Delete checkpoint" : editingLine ? "Delete selected waypoints" : "Delete selected points")
                if (action === "select") button.setAttribute("aria-label", editingCP ? "Select checkpoint" : editingLine ? "Select waypoints" : "Select points or segments")
                if (action === "draw") button.setAttribute("aria-label", editingCP ? "Add checkpoint" : editingLine ? "Add waypoint" : "Add point")
                if (["draw", "select"].includes(action)) {
                    const active = action === this.activeTool
                    button.setAttribute("aria-pressed", String(active))
                    button.classList.toggle("accent", active)
                }
                if (action === "preview") button.setAttribute("aria-pressed", String(this.preview))
            }
    }

    render() {
        const model = this.drag && ["move", "handle"].includes(this.drag.kind) ? this.drag.draft : this.history.model
        if (this.path) this.setAttribute("data-source", this.path)
        else this.removeAttribute("data-source")
        const ids = new Set(model.points.map((point) => point.id))
        this.selected = new Set([...this.selected].filter((id) => ids.has(id)))
        const camera = this.camera
        this.svg.setAttribute("viewBox", `${camera.x} ${camera.y} ${camera.width} ${camera.height}`)
        this.svg.setAttribute(
            "cursor",
            this.drag && this.drag.kind === "pan"
                ? "grabbing"
                : this.spacePressed
                  ? "grab"
                  : this.activeTool === "draw"
                    ? "crosshair"
                    : "default",
        )
        const scale = this.screenScale()
        // Only generated, validated values enter this markup; imported SVG never does.
        const step = model.settings.gridSize
        const half = step / 2
        const gridId = `${this.centerlineId}-grid`
        const line = this.mode === "lines" && !this.preview ? this.activeGraph : null
        const branches = line?.branches ?? []
        const colors = ["#80e9ff", "#e5aaff", "#aee88f", "#ffa78d"]
        const branchColor = index => colors[index % colors.length]
        const limit = TRACK_COORDINATE_LIMIT
        this.svg.innerHTML = `<rect data-element="viewport-background" fill="${this.preview ? "#ffffff" : "#121c28"}"/>
${
    !this.preview && model.settings.grid
        ? `<defs><pattern id="${gridId}" patternUnits="userSpaceOnUse" x="${-half}" y="${-half}" width="${step}" height="${step}">
<path d="M ${half} 0 V ${step} M 0 ${half} H ${step}" stroke="#344457" fill="none"/>
</pattern></defs><rect x="${-limit}" y="${-limit}" width="${2 * limit}" height="${2 * limit}" fill="url(#${gridId})" pointer-events="none"/>`
        : ""
}
${renderTrack(model, this.centerlineId, this.preview ? "#263b50" : "#91e5ff", this.currentTheme(model))}
${renderFinishLine(model, this.currentTheme(model))}
${line ? renderTrackLine(line) : ""}
${branches.map((branch, index) => renderTrackLine(passingBranchView(line, branch), branchColor(index))).join("")}
${
    this.preview
        ? ""
        : `<g data-element="origin-marker" pointer-events="none" aria-hidden="true">
<path d="M -7 0 H 7 M 0 -7 V 7" stroke="#c5d5e5" stroke-width="1.5"/>
<text x="10" y="-8" font-size="11" fill="#c5d5e5" stroke="#121c28" stroke-width="2" paint-order="stroke">(0, 0)</text>
</g>`
}
<g data-element="points"></g><g data-element="checkpoints"></g>`
        if (line) {
            const layer = this.svg.querySelector('[data-element="points"]')
            const anchors = new Set(branches.flatMap(branch => [branch.fork, branch.merge]))
            let index = 0
            layer.innerHTML = [line, ...branches].map((route, routeIndex) => route.points.map(({ x, y, id }, i) => {
                const selected = this.lineSelection.has(index)
                const color = selected ? "#ffffff" : routeIndex ? branchColor(routeIndex - 1) : "#ffcf66"
                const stroke = !routeIndex && anchors.has(id) ? "#80e9ff" : "#121c28"
                const label = routeIndex ? `Branch ${routeIndex}` : "Main line"
                return `<circle cx="${x}" cy="${y}" r="${5 / scale}" fill="${color}" stroke="${stroke}" stroke-width="${2 / scale}" data-line-point="${index++}" aria-label="${label} waypoint ${i + 1}"/>`
            }).join("")).join("")
        }
        if (!this.preview && this.mode === "cp") {
            const checkpoints = this.activeCheckpoints
            const layer = this.svg.querySelector('[data-element="checkpoints"]')
            layer.innerHTML = checkpoints.map(({ x, y, radius }, i) => {
                const color = i === this.cpSelected ? "#ffffff" : "#aee88f"
                return `<circle cx="${x}" cy="${y}" r="${radius}" fill="${color}" fill-opacity=".16" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="stroke" data-cp="${i}"/>`
            }).join("") + checkpoints.map(({ x, y }, i) =>
                `<g transform="translate(${x} ${y})"><g data-element="cp-handle" transform="scale(${1 / scale})"><circle r="10" fill="#121c28" data-cp="${i}"/><text fill="#ffffff" font-size="11" text-anchor="middle" y="4" pointer-events="none">${i + 1}</text></g></g>`,
            ).join("")
        }
        if (!this.preview && this.mode === "track") {
            this.renderSegmentOverlay(model, scale)
            const layer = this.svg.querySelector('[data-element="points"]')
            model.points.forEach((point, index) => {
                const circle = document.createElementNS(SVG_NS, "circle")
                for (const [name, value] of Object.entries({
                    cx: point.x,
                    cy: point.y,
                    r: 9 / scale,
                    fill: this.selected.has(point.id) ? "#ffcf66" : "#ffffff",
                    stroke: "#121c28",
                    "stroke-width": 3 / scale,
                    "data-id": point.id,
                    "aria-label": `Point ${index + 1}`,
                }))
                    circle.setAttribute(name, value)
                layer.append(circle)
                if (point.elevationM > 0) {
                    const label = document.createElementNS(SVG_NS, "g")
                    label.setAttribute("transform", `translate(${point.x} ${point.y})`)
                    label.setAttribute("pointer-events", "none")
                    const text = document.createElementNS(SVG_NS, "text")
                    text.setAttribute("data-element", "point-elevation")
                    text.setAttribute("x", "12")
                    text.setAttribute("y", "-8")
                    text.setAttribute("font-size", "12")
                    text.setAttribute("fill", "#ffffff")
                    text.setAttribute("stroke", "#121c28")
                    text.setAttribute("stroke-width", "3")
                    text.setAttribute("paint-order", "stroke")
                    text.textContent = `${point.elevationM} m`
                    label.append(text)
                    layer.append(label)
                }
                if (this.drag && this.drag.mergeTarget === point.id) {
                    const ring = document.createElementNS(SVG_NS, "circle")
                    for (const [name, value] of Object.entries({
                        cx: point.x,
                        cy: point.y,
                        r: 14 / scale,
                        fill: "none",
                        stroke: "#91e5ff",
                        "stroke-width": 2 / scale,
                        "pointer-events": "none",
                        "data-element": "merge-target",
                    }))
                        ring.setAttribute(name, value)
                    layer.append(ring)
                }
            })
        }
        if (this.drag && ["box", "line-box"].includes(this.drag.kind)) {
            const { start, end } = this.drag
            const box = document.createElementNS(SVG_NS, "rect")
            box.dataset.element = "selection-box"
            for (const [name, value] of Object.entries({
                x: Math.min(start.x, end.x),
                y: Math.min(start.y, end.y),
                width: Math.abs(start.x - end.x),
                height: Math.abs(start.y - end.y),
                fill: "#91e5ff",
                "fill-opacity": 0.12,
                stroke: "#91e5ff",
                "stroke-width": 1.5 / scale,
                "stroke-dasharray": `${4 / scale} ${4 / scale}`,
                "pointer-events": "none",
            }))
                box.setAttribute(name, value)
            this.svg.append(box)
        }
        this.updateControls()
        this.renderViewport()
    }

    renderSegmentOverlay(model, scale) {
        const segment = trackSegments(model).find((segment) => segment.id === this.selectedSegment)
        if (!segment) return
        const layer = document.createElementNS(SVG_NS, "g")
        layer.dataset.element = "segment-overlay"
        const draw = (tag, attributes) => {
            const element = document.createElementNS(SVG_NS, tag)
            for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
            layer.append(element)
        }
        const { a, b, c, d } = segment
        draw("path", {
            d: `M ${a.x} ${a.y} ${segment.shape === "curve" ? `C ${c.x} ${c.y} ${d.x} ${d.y} ${b.x} ${b.y}` : `L ${b.x} ${b.y}`}`,
            fill: "none",
            stroke: "#ffcf66",
            "stroke-width": 3 / scale,
            "pointer-events": "none",
            "data-element": "segment-highlight",
        })
        if (segment.shape === "curve") {
            for (const [handle, endpoint, control] of [
                ["start", a, c],
                ["end", b, d],
            ]) {
                draw("line", {
                    x1: endpoint.x,
                    y1: endpoint.y,
                    x2: control.x,
                    y2: control.y,
                    stroke: "#ffcf66",
                    "stroke-width": 1.5 / scale,
                    "pointer-events": "none",
                })
                draw("circle", {
                    cx: control.x,
                    cy: control.y,
                    r: 7 / scale,
                    fill: "#ffcf66",
                    stroke: "#121c28",
                    "stroke-width": 2 / scale,
                    "data-handle": handle,
                    "aria-label": `${handle === "start" ? "Start" : "End"} curve handle`,
                })
            }
        }
        // Controls stay above point handles, including coincident curve handles.
        this.svg.append(layer)
    }

    renderViewport() {
        updateTrackViewport(this.svg, this.camera)
        this.updateStatus()
    }

    updateStatus() {
        const model = this.drag && ["move", "handle"].includes(this.drag.kind) ? this.drag.draft : this.history.model
        const camera = this.camera
        const dirty = JSON.stringify(this.history.model) !== this.saved
        const road = this.activeRoad(model)
        this.status.className = ""
        if (this.mode === "cp") {
            const after = this.activeCheckpoints[this.cpSelected] ? `after CP ${this.cpSelected + 1}` : "at the end"
            this.status.textContent = this.preview ? "Preview" : this.drag?.kind === "cp" && this.drag.resize
                ? "Drag to set the checkpoint’s radius."
                : this.cpTool === "draw" ? `Add a checkpoint ${after}. Drag to set its radius.`
                : "Select a checkpoint to move or edit it, or to insert after it."
            return
        }
        if (this.mode === "lines") {
            this.status.textContent = this.lineDocument
                ? `${this.lineDirty ? "Unsaved · " : ""}${this.lineDocument.file}${this.lineSelection.size ? ` · ${this.lineSelection.size} selected` : ""}${this.lineTool === "draw" && !this.preview ? " · Click a line to add a waypoint" : ""}`
                : "Import a track line to edit its waypoints."
            return
        }
        this.status.textContent = `${dirty ? "Unsaved · " : ""}${this.path || "New blueprint"} · ${model.roads.length} roads${road ? ` · Road ${model.roads.indexOf(road) + 1} (${road.closed && road.pointIds.length > 2 ? "loop" : "open"})` : ""} · ${model.points.length} points · ${this.selected.size} points selected${this.selectedSegment ? ` · Segment ${model.segments.findIndex((segment) => segment.id === this.selectedSegment) + 1}` : ""} · ${Math.round((model.viewport.width / camera.width) * 100)}%${this.preview ? " · Preview" : this.drag?.mergeTarget ? " · Release to merge roads" : ""}`
    }

    screenScale() {
        const matrix = this.svg.getScreenCTM()
        if (!matrix || matrix.a <= 0) throw new Error("Track SVG has no screen transform")
        return matrix.a
    }

    canvasPoint(event) {
        const matrix = this.svg.getScreenCTM()
        if (!matrix) throw new Error("Track SVG has no screen transform")
        return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    }

    setMode(mode) {
        if (this.busy || this.mode === mode) return
        this.cancelDrag()
        this.mode = mode
        this.preview = false
        this.render()
    }

    setTool(tool) {
        if (!["draw", "select"].includes(tool)) throw new Error(`Unknown track tool: ${tool}`)
        if (this.busy || this.preview) return false
        if (this.mode === "cp") {
            this.cancelDrag()
            this.cpTool = tool
            this.svg.focus()
            this.render()
            return true
        }
        if (this.mode === "lines") {
            if (!this.lineDocument) return false
            this.cancelDrag()
            this.lineTool = tool
            this.svg.focus()
            this.render()
            return true
        }
        this.cancelDrag()
        this.tool = tool
        this.render()
        return true
    }

    togglePreview() {
        this.preview = !this.preview
        if (this.preview) this.zoomFit()
        else this.render()
    }

    resetCamera() {
        this.camera = fitTrackCamera([], this.history.model.viewport)
    }

    zoomAt(anchor, factor) {
        if (this.drag) {
            this.cancelDrag()
            this.render()
        }
        this.camera = zoomTrackCamera(this.camera, this.history.model.viewport, anchor, factor)
        this.renderViewport()
    }
    zoomIn() {
        this.zoomAt({ x: this.camera.x + this.camera.width / 2, y: this.camera.y + this.camera.height / 2 }, 1.2)
    }
    zoomOut() {
        this.zoomAt({ x: this.camera.x + this.camera.width / 2, y: this.camera.y + this.camera.height / 2 }, 0.8)
    }
    zoomFit() {
        this.cancelDrag()
        const model = this.history.model
        const bounds = [...model.points, ...trackSegments(model).flatMap((segment) => [segment.c, segment.d])]
        const style = model.rendering
        const width =
            trackRoadWidths(model).reduce((maximum, profile) => Math.max(maximum, profile.width), 0) || style.roadWidth
        const stroke = style.mode === "road" ? width + 2 * (style.edgeWidth + style.outlineWidth) : 12
        this.camera = fitTrackCamera(bounds, model.viewport, 40 + stroke / 2)
        this.render()
    }

    wheel(event) {
        event.preventDefault()
        if (this.busy || this.drag) return
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.svg.getBoundingClientRect().height : 1
        if ((event.ctrlKey || event.metaKey) && event.deltaY !== 0) {
            this.zoomAt(
                this.canvasPoint(event),
                trackWheelZoomFactor(event.deltaY, event.deltaMode, this.svg.getBoundingClientRect().height),
            )
        } else {
            const scale = this.screenScale()
            this.camera.x += (event.deltaX * unit) / scale
            this.camera.y += (event.deltaY * unit) / scale
            this.renderViewport()
        }
    }

    pointerDown(event) {
        if (this.busy || this.drag || ![0, 1].includes(event.button)) return
        const pan = event.button === 1 || this.spacePressed
        if (this.preview && !pan) return
        event.preventDefault()
        this.svg.focus()
        const position = this.canvasPoint(event)
        const model = this.history.model
        if (pan) {
            this.drag = {
                kind: "pan",
                pointerId: event.pointerId,
                clientX: event.clientX,
                clientY: event.clientY,
                camera: { ...this.camera },
                scale: this.screenScale(),
                temporary: this.spacePressed,
            }
        } else if (this.mode === "cp") {
            if (!this.startCheckpointDrag(event, position)) return
        } else if (this.mode === "lines") {
            if (!this.lineDocument) return
            if (this.lineTool === "draw") {
                const history = this.lineDocument.history
                const result = insertTrackGraphWaypoint(history.model, position, 8 / this.screenScale())
                if (result) {
                    history.commit(result.graph)
                    this.lineSelection = new Set([result.selected])
                    this.render()
                }
                return
            }
            const beforeSelection = new Set(this.lineSelection)
            const hit = event.target.getAttribute("data-line-point")
            if (hit === null) {
                const base = event.shiftKey ? beforeSelection : new Set()
                this.lineSelection = new Set(base)
                this.drag = { kind: "line-box", pointerId: event.pointerId, start: position, end: position,
                    base, beforeSelection }
            } else {
                const index = Number(hit)
                if (event.shiftKey && this.lineSelection.delete(index)) {
                    this.render()
                    return
                }
                if (event.shiftKey) this.lineSelection.add(index)
                else if (!this.lineSelection.has(index)) this.lineSelection = new Set([index])
                this.drag = { kind: "line", pointerId: event.pointerId, start: position, beforeSelection,
                    draft: this.activeGraph }
            }
        } else {
            const id = event.target.getAttribute("data-id")
            const handle = event.target.getAttribute("data-handle")
            const beforeSegment = this.selectedSegment
            const beforeSelection = new Set(this.selected)
            if (handle) {
                if (!this.selectedSegment) throw new Error("Curve handle has no selected segment")
                this.drag = {
                    kind: "handle",
                    pointerId: event.pointerId,
                    start: position,
                    scale: this.screenScale(),
                    handle,
                    segmentId: this.selectedSegment,
                    draft: structuredClone(model),
                    beforeSelection,
                    beforeSegment,
                    moved: false,
                }
            } else if (id) {
                const road = model.roads.find((road) => road.pointIds.includes(id))
                if (!road) throw new Error("Point has no road")
                if (this.tool === "draw" && !event.shiftKey && this.selected.size === 1) {
                    const sourceId = [...this.selected][0]
                    if (canJoinTrackEndpoints(model, sourceId, id)) {
                        this.history.commit(connectTrackEndpoints(model, sourceId, id))
                        this.selected = new Set([id])
                        this.selectedSegment = null
                        this.render()
                        return
                    }
                }
                const first = road.pointIds[0],
                    last = road.pointIds.at(-1)
                if (
                    this.tool === "draw" &&
                    !event.shiftKey &&
                    !road.closed &&
                    road.pointIds.length >= 3 &&
                    this.selected.size === 1 &&
                    ((id === first && this.selected.has(last)) || (id === last && this.selected.has(first)))
                ) {
                    this.toggleLoop()
                    return
                }
                this.selectedSegment = null
                if (event.shiftKey) {
                    if (this.selected.has(id)) {
                        this.selected.delete(id)
                        this.render()
                        return
                    }
                    this.selected.add(id)
                } else if (!this.selected.has(id)) this.selected = new Set([id])
                this.drag = {
                    kind: "move",
                    pointerId: event.pointerId,
                    start: position,
                    scale: this.screenScale(),
                    draft: structuredClone(model),
                    ids: new Set(this.selected),
                    beforeSelection,
                    beforeSegment,
                    moved: false,
                }
            } else if (this.tool === "select") {
                const hit = nearestSegment(model, position, false, 6 / this.screenScale())
                if (hit) {
                    this.selected.clear()
                    this.selectedSegment = model.segments[hit.index].id
                    this.render()
                    return
                }
                this.selectedSegment = null
                const base = event.shiftKey ? new Set(this.selected) : new Set()
                this.selected = new Set(base)
                this.drag = {
                    kind: "box",
                    pointerId: event.pointerId,
                    start: position,
                    end: position,
                    base,
                    beforeSelection,
                    beforeSegment,
                }
            } else {
                const hit = nearestSegment(model, position, true, 6 / this.screenScale())
                const point = hit ? segmentPoint(trackSegments(model)[hit.index], hit.t) : position
                if (!isTrackPositionInBounds(point.x, point.y)) return
                const added = { id: crypto.randomUUID(), ...placePoint(model, point.x, point.y) }
                let next
                if (hit) next = insertTrackPoint(model, hit.index, added, hit.t)
                else {
                    if (this.selected.size > 1) return
                    const originId = this.selected.size === 1 ? [...this.selected][0] : null
                    next = addTrackPoint(model, added, originId)
                }
                this.selectedSegment = null
                this.selected = new Set([added.id])
                this.history.commit(next)
                this.render()
                return
            }
        }
        this.svg.setPointerCapture(event.pointerId)
        this.render()
    }

    pointerMove(event) {
        if (!this.drag || event.pointerId !== this.drag.pointerId) return
        const drag = this.drag
        if (drag.kind === "pan") {
            this.camera = {
                ...drag.camera,
                x: drag.camera.x - (event.clientX - drag.clientX) / drag.scale,
                y: drag.camera.y - (event.clientY - drag.clientY) / drag.scale,
            }
        } else if (drag.kind === "cp") {
            const position = this.canvasPoint(event)
            const dx = position.x - drag.start.x, dy = position.y - drag.start.y
            const cp = drag.origin
            const limit = TRACK_COORDINATE_LIMIT
            drag.draft.checkpoints[this.cpSelected] = drag.resize ? {
                ...cp, radius: Math.hypot(dx, dy) * this.screenScale() < 3 ? cp.radius : Math.min(limit, Math.hypot(dx, dy)),
            } : { ...cp, x: Math.max(-limit, Math.min(limit, cp.x + dx)), y: Math.max(-limit, Math.min(limit, cp.y + dy)) }
        } else if (drag.kind === "line" || drag.kind === "line-box") {
            const position = this.canvasPoint(event)
            const line = this.lineDocument.history.model
            const points = trackLineWaypoints(line)
            if (drag.kind === "line-box") {
                drag.end = position
                this.lineSelection = pointsInBox(points, drag.start, position, drag.base, (_, index) => index)
            } else {
                const moved = moveTrackLineSelection({ points }, this.lineSelection,
                    { x: position.x - drag.start.x, y: position.y - drag.start.y }).points
                drag.draft = mapTrackLineRoutes(line, (route, start) => ({
                    ...route, points: moved.slice(start, start + route.points.length),
                }))
            }
        } else {
            const position = this.canvasPoint(event)
            if (drag.kind === "box") {
                drag.end = position
                this.selected = pointsInBox(this.history.model.points, drag.start, position, drag.base)
            } else {
                const delta = { x: position.x - drag.start.x, y: position.y - drag.start.y }
                if (!drag.moved && Math.hypot(delta.x, delta.y) * drag.scale < 2) return
                drag.moved = true
                // Every event translates the original points, not the previous frame's snapped draft.
                drag.draft =
                    drag.kind === "handle"
                        ? moveTrackHandle(this.history.model, drag.segmentId, drag.handle, position)
                        : moveTrackSelection(this.history.model, drag.ids, delta)
                if (drag.kind === "move" && drag.ids.size === 1) {
                    const id = [...drag.ids][0]
                    drag.mergeTarget = trackMergeTarget(this.history.model, id, position, 9 / this.screenScale())
                    if (drag.mergeTarget) {
                        const target = drag.draft.points.find((point) => point.id === drag.mergeTarget)
                        const source = drag.draft.points.find((point) => point.id === id)
                        source.x = target.x
                        source.y = target.y
                    }
                }
            }
        }
        this.render()
    }

    releaseDrag() {
        const drag = this.drag
        this.drag = null
        if (drag && this.svg.hasPointerCapture(drag.pointerId)) this.svg.releasePointerCapture(drag.pointerId)
        return drag
    }

    pointerUp(event) {
        if (!this.drag || event.pointerId !== this.drag.pointerId) return
        this.pointerMove(event)
        const drag = this.releaseDrag()
        if (drag.kind === "move" && drag.moved && drag.mergeTarget) {
            this.history.commit(mergeTrackEndpoints(drag.draft, [...drag.ids][0], drag.mergeTarget))
            this.selected = new Set([drag.mergeTarget])
        } else if (["move", "handle"].includes(drag.kind)) this.history.commit(drag.draft)
        else if (drag.kind === "line") this.lineDocument.history.commit(drag.draft)
        else if (drag.kind === "cp") this.cpDocument.history.commit(drag.draft)
        this.render()
    }

    pointerCancel(event) {
        if (this.drag && event.pointerId === this.drag.pointerId) {
            this.cancelDrag()
            this.render()
        }
    }

    cancelDrag() {
        const drag = this.releaseDrag()
        if (!drag) return
        if (drag.kind === "pan") this.camera = drag.camera
        else if (drag.kind === "line" || drag.kind === "line-box") this.lineSelection = drag.beforeSelection
        else if (drag.kind === "cp") this.cpSelected = drag.beforeSelection
        else {
            this.selected = drag.beforeSelection
            this.selectedSegment = drag.beforeSegment
        }
    }

    loseFocus() {
        this.spacePressed = false
        this.cancelDrag()
        this.render()
    }

    keyUp(event) {
        if (event.key !== " ") return
        event.preventDefault()
        this.spacePressed = false
        if (this.drag && this.drag.kind === "pan" && this.drag.temporary) this.releaseDrag()
        this.render()
    }

    keyDown(event) {
        if (this.busy) return
        const mod = event.ctrlKey || event.metaKey
        const key = event.key.toLowerCase()
        if (event.key === " ") {
            event.preventDefault()
            this.spacePressed = true
            this.render()
        } else if (mod && key === "a" && !this.preview && this.mode !== "cp") {
            event.preventDefault()
            this.cancelDrag()
            if (this.mode === "lines") {
                const line = this.activeGraph
                if (line) this.lineSelection = new Set(trackLineWaypoints(line).keys())
            } else {
                this.selectedSegment = null
                this.selected = new Set(this.history.model.points.map((point) => point.id))
            }
            this.render()
        } else if (event.key === "Escape") {
            if (this.drag) this.cancelDrag()
            else if (this.mode === "lines") this.lineSelection.clear()
            else if (this.mode === "cp") this.cpSelected = -1
            else {
                this.selected.clear()
                this.selectedSegment = null
            }
            this.spacePressed = false
            this.render()
        }
    }

    clearSelection() {
        this.cancelDrag()
        if (this.mode === "cp") {
            this.cpSelected = -1
            this.render()
            return
        }
        if (this.mode === "lines") {
            this.lineSelection.clear()
            this.render()
            return
        }
        this.selected.clear()
        this.selectedSegment = null
        this.render()
    }
    deleteSelected() {
        if (this.preview) return
        this.cancelDrag()
        if (this.mode === "cp") {
            if (this.cpSelected < 0 || !this.cpDocument) return
            this.commitCheckpoints(this.activeCheckpoints.filter((_, i) => i !== this.cpSelected))
            this.cpSelected = -1
            this.render()
            return
        }
        if (this.mode === "lines") {
            const line = this.activeGraph
            const next = deleteTrackGraphWaypoints(line, this.lineSelection)
            if (next === line) return
            this.lineDocument.history.commit(next)
            this.lineSelection.clear()
            this.render()
            return
        }
        this.history.commit(deleteTrackPoints(this.history.model, this.selected))
        this.selected.clear()
        this.selectedSegment = null
        this.render()
    }
    splitSelected() {
        if (this.busy || this.preview) return
        this.cancelDrag()
        if (this.selected.size !== 1) return
        this.history.commit(splitTrackPoint(this.history.model, [...this.selected][0]))
        this.selected.clear()
        this.selectedSegment = null
        this.render()
    }
    setSelectedFinish() {
        if (this.busy || this.preview) return
        this.cancelDrag()
        if (this.selected.size !== 1) return
        this.history.commit(setFinishPoint(this.history.model, [...this.selected][0]))
        this.render()
    }
    toggleLoop() {
        if (this.busy || this.preview) return
        this.cancelDrag()
        const active = this.activeRoad()
        if (!active || (!active.closed && active.pointIds.length < 3)) return
        const next = structuredClone(this.history.model)
        const road = next.roads.find((road) => road.id === active.id)
        road.closed = !road.closed
        syncTrackSegments(next)
        this.history.commit(next)
        this.selectedSegment = null
        this.render()
    }
    undo() {
        this.cancelDrag()
        if (this.mode === "cp") {
            this.cpDocument?.history.undo()
            this.cpSelected = -1
            this.render()
            return
        }
        if (this.mode === "lines") {
            this.lineDocument?.history.undo()
            this.lineSelection.clear()
            this.render()
            return
        }
        const context = this.history.context
        this.history.undo()
        if (context !== this.history.context) this.resetCamera()
        this.render()
    }
    redo() {
        this.cancelDrag()
        if (this.mode === "cp") {
            this.cpDocument?.history.redo()
            this.cpSelected = -1
            this.render()
            return
        }
        if (this.mode === "lines") {
            this.lineDocument?.history.redo()
            this.lineSelection.clear()
            this.render()
            return
        }
        const context = this.history.context
        this.history.redo()
        if (context !== this.history.context) this.resetCamera()
        this.render()
    }

    createBranch() {
        const history = this.lineDocument.history
        const start = trackLineWaypoints(history.model).length
        const [fork, merge] = [...this.lineSelection].sort((a, b) => a - b)
        const line = createPassingBranch(history.model, fork, merge)
        history.commit(line)
        this.lineSelection = new Set(line.branches.at(-1).points.map((_, i) => start + i))
        this.render()
    }

    changeLinePoint(field) {
        const history = this.lineDocument.history
        const selected = trackLineWaypointRoute(history.model, this.linePoint)
        const point = { ...selected.path.points[selected.index] }
        const key = field.dataset.lineField
        if (!field.reportValidity()) return
        if (field.value === "") delete point[key]
        else point[key] = field.valueAsNumber
        history.commit(mapTrackLineRoutes(history.model, (route, start) => start === selected.start
            ? trackLineWithPoint(route, selected.index, point) : route))
        this.render()
    }

    insertLinePoint() {
        const history = this.lineDocument.history
        const line = history.model
        const selected = trackLineWaypointRoute(line, this.linePoint)
        const endpoint = selected.route ? line.points.find(point => point.id === selected.path.merge) : null
        if (history.commit(mapTrackLineRoutes(line, (route, start) => start === selected.start
            ? insertTrackLinePoint(route, selected.index, endpoint) : route)))
            this.lineSelection = new Set([this.linePoint + 1])
        this.render()
    }

    startCheckpointDrag(event, position) {
        const beforeSelection = this.cpSelected
        const resize = this.cpTool === "draw"
        const checkpoints = this.activeCheckpoints.slice()
        const hit = event.target.getAttribute("data-cp")
        if (resize) {
            if (checkpoints.length >= 64 || !isTrackPositionInBounds(position.x, position.y)) return false
            if (!this.cpDocument) this.setCheckpointDocument({ format: "gams.track-checkpoints", version: 1, checkpoints: [] }, "")
            this.cpSelected = checkpoints[beforeSelection] ? beforeSelection + 1 : checkpoints.length
            checkpoints.splice(this.cpSelected, 0, { x: position.x, y: position.y,
                radius: this.history.model.rendering.roadWidth / 2,
                heightM: checkpoints[this.cpSelected - 1]?.heightM ?? 0 })
        } else {
            this.cpSelected = hit === null ? -1 : Number(hit)
            if (this.cpSelected < 0) {
                this.render()
                return false
            }
        }
        this.drag = { kind: "cp", pointerId: event.pointerId, start: position, resize, beforeSelection,
            origin: checkpoints[this.cpSelected], draft: { ...this.cpDocument.history.model, checkpoints } }
        return true
    }

    commitCheckpoints(checkpoints) {
        const history = this.cpDocument.history
        history.commit({ ...history.model, checkpoints })
    }

    changeCheckpoint(field) {
        const key = field.dataset.cpField
        field.setCustomValidity(key === "radius" && field.valueAsNumber <= 0 ? "Radius must be positive" : "")
        const valid = field.reportValidity()
        field.setCustomValidity("")
        if (!valid) return
        this.commitCheckpoints(this.activeCheckpoints.map((cp, i) => i === this.cpSelected
            ? { ...cp, [key]: field.valueAsNumber } : cp))
        this.render()
    }

    reorderCheckpoint(direction) {
        const checkpoints = this.activeCheckpoints.slice()
        const from = this.cpSelected, to = from + direction
        if (from < 0 || to < 0 || to >= checkpoints.length) return
        const [checkpoint] = checkpoints.splice(from, 1)
        checkpoints.splice(to, 0, checkpoint)
        this.commitCheckpoints(checkpoints)
        this.cpSelected = to
        this.render()
    }

    setCheckpointDocument(value, file) {
        this.cpOverlay = { path: this.path, file, history: new TrackHistory(value, null, validateTrackCheckpoints),
            saved: JSON.stringify(value) }
        this.cpSelected = -1
    }

    async openCheckpoints(sourcePath) {
        if (this.cpDirty) throw new Error("Save or undo checkpoint edits before opening another file")
        const file = sourcePath ?? await this.choose("chooser", "*.track-cp.json")
        if (!file) return false
        const source = unwrap(await runtime.invoke("fs/fs::read-text", file))
        if (source.length > 65536) throw new Error("Checkpoint file exceeds 64 KiB")
        this.setCheckpointDocument(JSON.parse(source), file)
        return true
    }

    async openLine(sourcePath) {
        if (this.lineDirty) throw new Error("Save or undo line edits before importing another line")
        const file = sourcePath ?? await this.choose("chooser", "*.track-line.json")
        if (!file) return false
        const source = unwrap(await runtime.invoke("fs/fs::read-text", file))
        const line = importTrackLine(source)
        this.lineOverlay = { path: this.path, file, history: new TrackHistory(line, null, validateTrackLine),
            saved: JSON.stringify(line) }
        this.lineSelection.clear()
        return true
    }

    async saveSidecar(doc, filter, saveAs = false) {
        if (!doc) return false
        let file = saveAs || !doc.file ? await this.choose("saver", filter) : doc.file
        if (!file) return false
        const suffix = filter.slice(1)
        if (!file.endsWith(suffix)) file += suffix
        const line = doc.history.model
        unwrap(await runtime.invoke("fs/fs::write-text", file, `${JSON.stringify(line, null, 2)}\n`))
        doc.file = file
        doc.saved = JSON.stringify(line)
        return true
    }

    async choose(mode, filter = "*.svg") {
        const line = filter === "*.track-line.json"
        const cp = filter === "*.track-cp.json"
        const kind = cp ? "checkpoints" : line ? "track line" : "track SVG"
        const name = line ? this.lineDocument?.history.model.name ?? "driving-line" : this.history.model.name
        const defaultName = `${name.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "track"}${filter.slice(1)}`
        const result = unwrap(
            await runtime.call("ui.popup.open", {
                title: `${mode === "chooser" ? (line ? "Import" : "Open") : "Save"} ${kind}`,
                size: "medium",
                tag: "view-files",
                props: {
                    mode,
                    filter,
                    defaultName,
                },
            }),
        )
        if (!result || result.cancelled) return null
        if (mode === "saver") {
            if (typeof result.path !== "string" || !result.path) throw new Error("Save chooser returned no path")
            return result.path
        }
        const selection = Array.isArray(result.selection) ? result.selection[0] : result.selection
        if (!selection || typeof selection.path !== "string" || !selection.path)
            throw new Error("Open chooser returned no path")
        return selection.path
    }

    async open(input) {
        if (this.lineDirty || this.cpDirty) throw new Error("Save or undo line and checkpoint edits before opening another blueprint")
        const path =
            typeof input === "string"
                ? input
                : input && typeof input.path === "string"
                  ? input.path
                  : await this.choose("chooser")
        if (!path) return false
        const source = unwrap(await runtime.invoke("fs/fs::read-text", path))
        const model = importBlueprint(source)
        model.themeId = resolveTrackTheme(this.themes, model.themeId)
        this.cancelDrag()
        // Opening is undoable, so an accidental open cannot discard a sketch.
        this.history.commit(model, { path, saved: JSON.stringify(model) })
        this.selected.clear()
        this.selectedSegment = null
        this.zoomFit()
        return true
    }

    async save() {
        if (this.mode === "cp") return this.saveSidecar(this.cpDocument, "*.track-cp.json")
        if (this.mode === "lines") return this.saveSidecar(this.lineDocument, "*.track-line.json")
        return this.path ? this.write(this.path) : this.saveAs()
    }
    async saveAs() {
        if (this.mode === "cp") return this.saveSidecar(this.cpDocument, "*.track-cp.json", true)
        if (this.mode === "lines") return this.saveSidecar(this.lineDocument, "*.track-line.json", true)
        const path = await this.choose("saver")
        if (!path) return false
        return this.write(path.endsWith(".svg") ? path : `${path}.svg`)
    }
    async write(path) {
        const model = this.history.model
        unwrap(await runtime.invoke("fs/fs::write-text", path, this.exportTrack()))
        if (this.lineDocument) this.lineDocument.path = path
        if (this.cpDocument) this.cpDocument.path = path
        this.path = path
        this.setAttribute("data-source", path)
        this.saved = JSON.stringify(model)
        this.render()
        return true
    }
    exportTrack() {
        const model = this.history.model
        const themeId = resolveTrackTheme(this.themes, model.themeId)
        return exportBlueprint({ ...model, themeId }, this.themes.get(themeId))
    }

    download() {
        const url = URL.createObjectURL(new Blob([this.exportTrack()], { type: "image/svg+xml" }))
        const anchor = document.createElement("a")
        anchor.href = url
        anchor.download = `${this.history.model.name.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "track"}.svg`
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
}

customElements.define("view-track", ViewTrack)
