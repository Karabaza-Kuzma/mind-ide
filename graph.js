const GRAPH_NODE_COLORS = {
    axiom: '#60a5fa',
    rule: '#34d399',
    fact: '#c084fc',
    hypothesis: '#fbbf24',
    deprecated: '#71717a',
    inbox: '#38bdf8'
};

class MindGraph {
    constructor() {
        this.canvas = document.getElementById('graph-canvas');
        this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
        this.nodes = [];
        this.edges = [];
        this.selectedNode = null;
        this.hoveredNode = null;
        this.draggedNode = null;
        this.isPanning = false;
        this.panStart = { x: 0, y: 0 };
        this.camera = { x: 0, y: 0, scale: 1 };
        this.pinchDist = null;
        this.animId = null;
        this.onOpenCallback = null;
    }

    init(onOpenCallback) {
        this.onOpenCallback = onOpenCallback;
        if (!this.canvas) return;

        window.addEventListener('resize', () => {
            if (!document.getElementById('graph-modal').classList.contains('hidden')) {
                this.resizeCanvas();
            }
        });

        this.bindEvents();
    }

    resizeCanvas() {
        const rect = this.canvas.parentElement.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = rect.width * dpr;
        this.canvas.height = rect.height * dpr;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.width = rect.width;
        this.height = rect.height;
    }

    buildData(atomsMap, activeFilename) {
        this.nodes = [];
        this.edges = [];
        const nodeMap = {};
        const atomList = Object.values(atomsMap).filter(a => a.filename !== '_template.md');

        const radius = Math.max(120, atomList.length * 18);
        atomList.forEach((atom, i) => {
            const angle = (2 * Math.PI * i) / Math.max(1, atomList.length);
            const node = {
                id: atom.meta.id,
                filename: atom.filename,
                type: VALID_TYPES.has(atom.meta.type) ? atom.meta.type : 'hypothesis',
                claim: atom.claim || '(Без утверждения)',
                deps: Array.isArray(atom.meta.depends_on) ? atom.meta.depends_on : [],
                contradicts: Array.isArray(atom.meta.contradicts) ? atom.meta.contradicts : [],
                x: Math.cos(angle) * radius,
                y: Math.sin(angle) * radius,
                vx: 0,
                vy: 0,
                r: atom.meta.type === 'axiom' ? 20 : 16
            };
            this.nodes.push(node);
            nodeMap[node.id] = node;
            if (atom.filename === activeFilename) {
                this.selectedNode = node;
            }
        });

        const contraPairs = new Set();
        this.nodes.forEach(node => {
            node.deps.forEach(depId => {
                if (nodeMap[depId]) {
                    this.edges.push({ from: node, to: nodeMap[depId], kind: 'dep' });
                }
            });
            node.contradicts.forEach(conId => {
                if (nodeMap[conId]) {
                    const key = [node.id, conId].sort().join('::');
                    if (!contraPairs.has(key)) {
                        contraPairs.add(key);
                        this.edges.push({ from: node, to: nodeMap[conId], kind: 'con' });
                    }
                }
            });
        });
    }

    open(atomsMap, activeFilename) {
        const modal = document.getElementById('graph-modal');
        modal.classList.remove('hidden');
        this.resizeCanvas();
        this.selectedNode = null;
        this.buildData(atomsMap, activeFilename);
        this.resetCamera();
        this.updatePreview(this.selectedNode);

        if (this.animId) cancelAnimationFrame(this.animId);
        const loop = () => {
            this.stepPhysics();
            this.draw();
            this.animId = requestAnimationFrame(loop);
        };
        loop();
    }

    close() {
        document.getElementById('graph-modal').classList.add('hidden');
        if (this.animId) {
            cancelAnimationFrame(this.animId);
            this.animId = null;
        }
    }

    resetCamera() {
        this.camera = { x: this.width / 2, y: this.height / 2, scale: 1 };
    }
    stepPhysics() {
        const repulsion = 3600;
        const springLen = 135;
        const springK = 0.025;
        const centerPull = 0.008;
        const damping = 0.82;

        for (let i = 0; i < this.nodes.length; i++) {
            const a = this.nodes[i];
            a.vx += -a.x * centerPull;
            a.vy += -a.y * centerPull;

            for (let j = i + 1; j < this.nodes.length; j++) {
                const b = this.nodes[j];
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                let distSq = dx * dx + dy * dy || 1;
                if (distSq < 90000) {
                    const dist = Math.sqrt(distSq);
                    const force = repulsion / distSq;
                    const fx = (dx / dist) * force;
                    const fy = (dy / dist) * force;
                    a.vx -= fx;
                    a.vy -= fy;
                    b.vx += fx;
                    b.vy += fy;
                }
            }
        }

        this.edges.forEach(edge => {
            const dx = edge.to.x - edge.from.x;
            const dy = edge.to.y - edge.from.y;
            const dist = Math.sqrt(dx * dx + dy * dy) || 1;
            const diff = dist - springLen;
            const force = diff * springK;
            const fx = (dx / dist) * force;
            const fy = (dy / dist) * force;
            edge.from.vx += fx;
            edge.from.vy += fy;
            edge.to.vx -= fx;
            edge.to.vy -= fy;
        });

        this.nodes.forEach(n => {
            if (n === this.draggedNode) {
                n.vx = 0;
                n.vy = 0;
                return;
            }
            n.vx *= damping;
            n.vy *= damping;
            n.x += n.vx;
            n.y += n.vy;
        });
    }

    getNeighborIds(node) {
        if (!node) return null;
        const set = new Set([node.id]);
        this.edges.forEach(e => {
            if (e.from.id === node.id) set.add(e.to.id);
            if (e.to.id === node.id) set.add(e.from.id);
        });
        return set;
    }

    draw() {
        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.width, this.height);
        ctx.save();
        ctx.translate(this.camera.x, this.camera.y);
        ctx.scale(this.camera.scale, this.camera.scale);

        const active = this.selectedNode || this.hoveredNode;
        const neighbors = this.getNeighborIds(active);

        this.edges.forEach(edge => {
            const isConnected = !active || (edge.from.id === active.id || edge.to.id === active.id);
            ctx.globalAlpha = isConnected ? 0.9 : 0.14;
            ctx.beginPath();
            ctx.moveTo(edge.from.x, edge.from.y);
            ctx.lineTo(edge.to.x, edge.to.y);

            if (edge.kind === 'con') {
                ctx.strokeStyle = '#ef4444';
                ctx.lineWidth = isConnected ? 2.2 : 1.2;
                ctx.setLineDash([6, 5]);
                ctx.stroke();
                ctx.setLineDash([]);
            } else {
                ctx.strokeStyle = '#60a5fa';
                ctx.lineWidth = isConnected ? 2 : 1.2;
                ctx.stroke();
                this.drawArrow(ctx, edge.from, edge.to);
            }
        });

        this.nodes.forEach(node => {
            const isHighlighted = !neighbors || neighbors.has(node.id);
            ctx.globalAlpha = isHighlighted ? 1 : 0.22;

            ctx.beginPath();
            ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
            ctx.fillStyle = '#1c1c1f';
            ctx.fill();
            ctx.lineWidth = (this.selectedNode && this.selectedNode.id === node.id) ? 3.5 : 2.2;
            ctx.strokeStyle = GRAPH_NODE_COLORS[node.type] || '#e4e4e7';
            ctx.stroke();

            ctx.fillStyle = '#e4e4e7';
            ctx.font = '11px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(node.id, node.x, node.y + node.r + 13);
        });

        ctx.restore();
    }

    drawArrow(ctx, from, to) {
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const tipX = to.x - Math.cos(angle) * (to.r + 4);
        const tipY = to.y - Math.sin(angle) * (to.r + 4);
        const len = 8;

        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - len * Math.cos(angle - 0.4), tipY - len * Math.sin(angle - 0.4));
        ctx.lineTo(tipX - len * Math.cos(angle + 0.4), tipY - len * Math.sin(angle + 0.4));
        ctx.closePath();
        ctx.fillStyle = '#60a5fa';
        ctx.fill();
    }
    screenToWorld(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: (clientX - rect.left - this.camera.x) / this.camera.scale,
            y: (clientY - rect.top - this.camera.y) / this.camera.scale
        };
    }

    findNodeAt(wx, wy) {
        for (let i = this.nodes.length - 1; i >= 0; i--) {
            const n = this.nodes[i];
            const dx = wx - n.x;
            const dy = wy - n.y;
            if (dx * dx + dy * dy <= (n.r + 6) * (n.r + 6)) {
                return n;
            }
        }
        return null;
    }

    updatePreview(node) {
        const box = document.getElementById('graph-preview');
        if (!node) {
            box.classList.add('hidden');
            return;
        }
        document.getElementById('gp-id').innerText = node.id;
        const typeEl = document.getElementById('gp-type');
        typeEl.className = 'node-type type-' + node.type;
        typeEl.innerText = node.type;
        document.getElementById('gp-claim').innerText = node.claim;

        const parts = [];
        if (node.deps.length > 0) parts.push('Опора: ' + node.deps.join(', '));
        if (node.contradicts.length > 0) parts.push('Конфликт: ' + node.contradicts.join(', '));
        document.getElementById('gp-relations').innerText = parts.length ? parts.join(' | ') : 'Связей в YAML пока нет';
        box.classList.remove('hidden');
    }

    bindEvents() {
        let downPos = { x: 0, y: 0 };

        this.canvas.addEventListener('mousedown', (e) => {
            downPos = { x: e.clientX, y: e.clientY };
            const w = this.screenToWorld(e.clientX, e.clientY);
            const hit = this.findNodeAt(w.x, w.y);
            if (hit) {
                this.draggedNode = hit;
            } else {
                this.isPanning = true;
                this.panStart = { x: e.clientX - this.camera.x, y: e.clientY - this.camera.y };
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.canvas || document.getElementById('graph-modal').classList.contains('hidden')) return;
            const w = this.screenToWorld(e.clientX, e.clientY);
            if (this.draggedNode) {
                this.draggedNode.x = w.x;
                this.draggedNode.y = w.y;
            } else if (this.isPanning) {
                this.camera.x = e.clientX - this.panStart.x;
                this.camera.y = e.clientY - this.panStart.y;
            } else {
                this.hoveredNode = this.findNodeAt(w.x, w.y);
                this.canvas.style.cursor = this.hoveredNode ? 'pointer' : 'grab';
            }
        });

        window.addEventListener('mouseup', (e) => {
            const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
            if (moved < 5 && (this.draggedNode || this.isPanning)) {
                this.selectedNode = this.draggedNode || null;
                this.updatePreview(this.selectedNode);
            }
            this.draggedNode = null;
            this.isPanning = false;
        });

        this.canvas.addEventListener('dblclick', (e) => {
            const w = this.screenToWorld(e.clientX, e.clientY);
            const hit = this.findNodeAt(w.x, w.y);
            if (hit && this.onOpenCallback) this.onOpenCallback(hit.filename);
        });

        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.12 : 0.89;
            this.camera.scale = Math.min(3, Math.max(0.35, this.camera.scale * factor));
        }, { passive: false });

        this.bindTouchEvents();
    }

    bindTouchEvents() {
        let touchDown = { x: 0, y: 0 };

        this.canvas.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                const t = e.touches[0];
                touchDown = { x: t.clientX, y: t.clientY };
                const w = this.screenToWorld(t.clientX, t.clientY);
                const hit = this.findNodeAt(w.x, w.y);
                if (hit) this.draggedNode = hit;
                else {
                    this.isPanning = true;
                    this.panStart = { x: t.clientX - this.camera.x, y: t.clientY - this.camera.y };
                }
            } else if (e.touches.length === 2) {
                this.draggedNode = null;
                this.isPanning = false;
                this.pinchDist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                );
            }
        }, { passive: true });

        this.canvas.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) {
                const t = e.touches[0];
                if (this.draggedNode) {
                    const w = this.screenToWorld(t.clientX, t.clientY);
                    this.draggedNode.x = w.x;
                    this.draggedNode.y = w.y;
                } else if (this.isPanning) {
                    this.camera.x = t.clientX - this.panStart.x;
                    this.camera.y = t.clientY - this.panStart.y;
                }
            } else if (e.touches.length === 2 && this.pinchDist) {
                const newDist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                );
                this.camera.scale = Math.min(3, Math.max(0.35, this.camera.scale * (newDist / this.pinchDist)));
                this.pinchDist = newDist;
            }
        }, { passive: true });

        this.canvas.addEventListener('touchend', (e) => {
            if (e.changedTouches.length === 1 && this.pinchDist === null) {
                const t = e.changedTouches[0];
                if (Math.hypot(t.clientX - touchDown.x, t.clientY - touchDown.y) < 8) {
                    this.selectedNode = this.draggedNode || null;
                    this.updatePreview(this.selectedNode);
                }
            }
            if (e.touches.length < 2) this.pinchDist = null;
            this.draggedNode = null;
            this.isPanning = false;
        });
    }
}

const mindGraph = new MindGraph();
