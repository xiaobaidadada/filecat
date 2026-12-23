import {Node as PmNode} from "prosemirror-model";
import {EditorView, NodeView} from "prosemirror-view";
import {TextSelection} from "prosemirror-state";
import {mount_math, unwrap_math} from "./md_math";

/**
 * 数学公式在编辑器里的展示。
 *
 * 交互（对齐 Typora）：
 *   · 光标不在公式上时，显示 KaTeX 排版好的公式
 *   · 光标进入公式时，原地变回 LaTeX 源码，可以直接改
 *   · 改完光标移开，又变回排版结果
 *
 * 「原地」是重点：不动文档光标位置、不改变块的高度结构，
 * 只是这个 NodeView 在自己的 DOM 里换一套内容。
 *
 * 与 html_block 的区别在驱动方式：HTML 块靠点右上角标签切换，
 * 公式靠光标进出 —— 因为公式是要反复对照源码调的东西，
 * 让用户「先点源码再点回来」太笨。这也正是 Typora 的做法。
 *
 * 两种公式（行内 / 块级）共用这一个类：DOM 结构、编辑逻辑完全一样，
 * 区别只是外层标签与 CSS（块级居中、行内跟着文字走）。
 */

export class MathView implements NodeView {
    dom: HTMLElement;
    private node: PmNode;
    private view: EditorView;
    private get_pos: () => number;
    /** 排版结果的容器 */
    private render_box: HTMLElement;
    /** 源码编辑框（只在源码态显示） */
    private source_input: HTMLTextAreaElement;
    /** 当前是否处于源码态（光标在公式内） */
    private editing = false;
    /** 源码编辑中的临时值；未编辑时为 null */
    private draft: string | null = null;
    /** 上一次渲染用的 raw，避免同一内容反复重排 */
    private painted_raw = "";

    constructor(node: PmNode, view: EditorView, get_pos: () => number) {
        this.node = node;
        this.view = view;
        this.get_pos = get_pos;

        const is_block = node.type.name === "math_block";
        this.dom = document.createElement(is_block ? "div" : "span");
        this.dom.className = is_block ? "md-math md-math--block" : "md-math md-math--inline";
        this.dom.setAttribute("contenteditable", "false");

        this.render_box = document.createElement("span");
        this.render_box.className = "md-math__render";

        this.source_input = document.createElement("textarea");
        this.source_input.className = "md-math__source";
        this.source_input.setAttribute("spellcheck", "false");
        this.source_input.setAttribute("wrap", "off");
        this.source_input.setAttribute("rows", "1");

        this.dom.append(this.render_box, this.source_input);

        // 源码区的事件不能冒泡给编辑器，否则会被当成正文输入处理
        this.source_input.addEventListener("input", () => {
            this.draft = this.source_input.value;
            this.auto_size();
        });
        // 失焦：把内容写回节点，并回到排版态
        this.source_input.addEventListener("blur", () => {
            this.commit();
            this.set_editing(false);
        });
        this.source_input.addEventListener("keydown", e => {
            e.stopPropagation();
            // Esc：放弃本次修改，回到渲染态
            if (e.key === "Escape") {
                e.preventDefault();
                this.draft = null;
                this.set_editing(false);
                this.view.focus();
                return;
            }
            // Enter 在源码末尾：写完了，退出公式并在下一个块里继续（类似 Typora 的「回车换行」体验）
            // Enter 在源码中间或 Shift+Enter：正常换行，写多行 LaTeX
            if (e.key === "Enter" && !e.shiftKey) {
                const el = this.source_input;
                const at_end = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
                if (at_end) {
                    e.preventDefault();
                    this.commit();
                    this.set_editing(false);
                    this.move_to_following_block();
                }
            }
        });
        for (const type of ["beforeinput", "paste", "input", "keyup", "keypress"]) {
            this.source_input.addEventListener(type, e => e.stopPropagation());
        }

        // 点击渲染区 = 进入编辑（选区也会跟着进到节点内）
        this.render_box.addEventListener("mousedown", e => {
            e.preventDefault();
            e.stopPropagation();
            this.focus_source();
        });

        this.paint(node);
    }

    /** 按当前状态刷新 DOM */
    private paint(node: PmNode) {
        const raw = node.attrs.raw as string;
        if (this.editing) {
            this.dom.setAttribute("data-mode", "source");
            if (this.draft === null) {
                this.source_input.value = raw;
            }
            this.auto_size();
            return;
        }
        this.dom.setAttribute("data-mode", "preview");
        if (this.painted_raw === raw) {
            return;
        }
        this.painted_raw = raw;
        const holder = this.render_box;
        holder.classList.add("md-math--loading");
        holder.textContent = "";
        // 渲染是异步的（KaTeX 首次要动态加载）；期间保留源码文本，
        // 让用户至少看到自己写的东西，而不是一块空白。
        holder.textContent = raw;
        mount_math(holder, node.attrs.tex as string, node.type.name === "math_block" ? "block" : "inline", raw);
    }

    /** 让 textarea 的高度跟着内容走，避免出现纵向滚动条 */
    private auto_size() {
        const el = this.source_input;
        el.style.height = "0px";
        el.style.height = `${el.scrollHeight}px`;
    }

    /** 进入源码态并把光标放进去 */
    private focus_source() {
        if (this.editing) {
            return;
        }
        this.set_editing(true);
        this.source_input.focus();
        // 光标放到末尾，方便接着改
        this.source_input.setSelectionRange(this.source_input.value.length, this.source_input.value.length);
    }

    private set_editing(on: boolean) {
        if (this.editing === on) {
            return;
        }
        this.editing = on;
        this.paint(this.node);
    }

    /** 把源码态的改动写回节点属性 */
    private commit() {
        if (this.draft === null) {
            return;
        }
        const next = this.draft;
        this.draft = null;
        if (next === this.node.attrs.raw) {
            return;
        }
        const pos = this.get_pos();
        const node = this.view.state.doc.nodeAt(pos);
        if (!node) {
            return;
        }
        // 用原始写法重新剥一次 tex：用户可能把 $a$ 改成了 $$a$$，
        // mode（行内/块级）由节点类型决定，不跟着变 —— 换行内/块级
        // 是结构变化，交给用户删掉重写，不在这里偷偷改。
        const parsed = unwrap_math(next);
        const tex = parsed?.tex ?? next;
        this.view.dispatch(
            this.view.state.tr.setNodeMarkup(pos, undefined, {...node.attrs, raw: next, tex}),
        );
        // 写回后清掉缓存标记，强制下一次重排
        this.painted_raw = "";
    }

    /**
     * 光标移到公式后面的位置。
     * 块级：进下一个块；如果公式是最后一个块，就在后面补一个空段落。
     * 行内：光标放到公式后面的文字位置。
     */
    private move_to_following_block() {
        const {state} = this.view;
        let pos: number;
        try {
            pos = this.get_pos();
        } catch {
            return;
        }
        const after = pos + this.node.nodeSize;
        const tr = state.tr;
        if (this.node.type.name === "math_block" && after >= state.doc.content.size) {
            // 公式后面没有内容了：补一个空段落接住光标
            const paragraph = state.schema.nodes.paragraph.create();
            tr.insert(after, paragraph);
            // 插入后的新位置要看 tr.doc，原 doc 里这个位置还不存在
            tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
        } else if (this.node.type.name === "math_block") {
            // 下一个块已经存在，直接进入
            tr.setSelection(TextSelection.near(state.doc.resolve(after), 1));
        } else {
            tr.setSelection(TextSelection.create(state.doc, after));
        }
        this.view.dispatch(tr.scrollIntoView());
        this.view.focus();
    }

    update(node: PmNode): boolean {
        if (node.type !== this.node.type) {
            return false;
        }
        const raw_changed = node.attrs.raw !== this.node.attrs.raw;
        this.node = node;
        if (raw_changed) {
            // 外部改了内容：清掉草稿，重画
            this.draft = null;
            this.painted_raw = "";
        }
        this.paint(node);
        return true;
    }

    /** 内部的原生事件（点渲染区、源码输入）不要被编辑器截走 */
    stopEvent(event: Event): boolean {
        return this.dom.contains(event.target as globalThis.Node);
    }

    ignoreMutation(): boolean {
        // 渲染区是我们自己写的，编辑器不该据此反推文档内容
        return true;
    }

    /** 公式是原子节点，不需要 ProseMirror 帮忙管 DOM */
    destroy() {
        this.draft = null;
    }
}
