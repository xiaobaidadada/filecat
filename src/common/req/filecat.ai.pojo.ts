export class ai_docs_item {
    dir: string;
    auto_load: boolean = false;
    note?: string;
}

export class ai_docs_setting {
    list: ai_docs_item[];
    param: string

    // 临时用
    docs_update_tag?: boolean
}

export class ai_docs_load_info {
    progress: any = "100"
    num: number = 0;
    size: number = 0;
    char_num: number = 0;
    total_num: number = 0;
    consume_time_ms_len: number = 0;

    init_statics(total_num: number) {
        this.progress = 0;
        this.num = 0;
        this.size = 0;
        this.char_num = 0;
        this.total_num = total_num
        this.consume_time_ms_len = 0;
    }
}

export class ai_docs_setting_param {
    docs_max_char_num = 10000
    dir_recursion_depth = 10
    ignore_dir: string | string[] = ["node_modules", ".git", "*.pdf", "*.dll", "build", ".ieda", "package-lock.json", "*.zip", "*.exe", "*.rar", "*.gz", "*.lock", "*.png", "images", "*.woff2", "*.svg", "*.webp", "*.jpg"]
    max_file_num = 5000
    max_file_byte_size = 20_000_000
    max_file_concurrency = 2
    await_time_ms_len = 500
    await_file_num = 100
    use_zh_segmentation = true
    allow_file_path = ["*.txt", "*.md", "*.html", "*.js", "*.ts", "*.tsx", "*.json", "*.csv", "*.xml", "*.css", "*.java", "*.go", "*.php", "*.c", "*.cc", "*.cpp", "*.h", "*.py"]
    index_storage_type: 'sqlite' | 'memory' = 'memory'
}

export const ai_docs_setting_param_default = `
# 获取的最多字符数量 优先级大于docs_max_char_num
docs_max_char_num=10000
# 读取知识库目录的时候，递归最大深度
dir_recursion_depth=10
# gitignore类型的忽略表达式，用于忽略某些文件不被索引，也支持数组 ["abc","node_modules"]
ignore_dir=["node_modules",".git","*.pdf","*.dll","build",".ieda","package-lock.json","*.zip","*.exe","*.rar","*.gz","*.lock","*.png","images","*.woff2","*.svg","*.webp","*.jpg","*.jpeg"]
# 只允许符合条件的目录，非文本内容加载在中文分词情况下特别消耗cpu
allow_file_path=["*.txt","*.md","*.html","*.js","*.ts","*.tsx","*.json","*.csv","*.xml","*.css","*.java","*.go","*.php","*.c","*.cc","*.cpp","*.h","*.py"]
# 加载最多文件数量
max_file_num=5000
# 可以加载的文件最大大小 默认是20MB 单位是字节
max_file_byte_size=20000000
# 文件加载最大并发数量 太大的话会影响机械硬盘的性能
max_file_concurrency=2
# 需要等待的目录时间间隔单位是毫秒，会让系统有时间释放临时内存
await_time_ms_len=500
# 配合await_time_ms_len读取多少个文件后进行等待
await_file_num=100
# 使用中文分词
use_zh_segmentation=true
# 索引的存储类型 memory sqlite
index_storage_type=memory
`

export class ai_agent_option_item {
    value: string;
    label: string;
}

export class ai_agent_option_item_extra {
    options_agent_url_list?: ai_agent_option_item[]
    options_agent_key_list?: ai_agent_option_item[]
    options_agent_model_list?: ai_agent_option_item[]
    // 扫描本地文件
    options_local_file_path_prompt_list?: string[];
    options_http_get_prompt_list?: string[];
}

/**
 * 请求类型枚举
 * - completions: 标准对话/聊天补全 (chat/completions)
 * - images:      图片生成 (images/generations)
 * - audio_speech: 文本转语音 (audio/speech)
 * - audio_transcription: 语音转文字 (audio/transcriptions)
 * - audio_translation: 语音翻译 (audio/translations)
 * - embeddings:  向量嵌入 (embeddings)
 */
export type LLMRequestType =
    | 'completions'
    | 'images'
    | 'audio_speech'
    | 'audio_transcription'
    | 'audio_translation'
    | 'embeddings';

export class ai_agent_Item {
    token: string;
    open: boolean = false;
    note: string;
    index: number;
    url: string;
    model: string;
    /** 请求类型，默认 completions 现在只用于动态拼凑 llm 的 url */
    request_type?: LLMRequestType;
    sys_prompt?: string;

    /** 额外参数（YAML 格式），字段定义见 ai_agent_item_dotenv */
    yaml_env?: string = '';

    /** 是否将此 model 注册为一个 tool，供 AI agent 在对话中动态调用 */
    tool_mode?: boolean = false;

    // show time
    show_options?: ai_agent_option_item_extra

    public static get_label_by_v(v?: string, list?: ai_agent_option_item[]) {
        if (!v || !list?.length) return v;
        for (const i of list) {
            if (i.value === v) return i.label;
        }
        return v;
    }

    public static have_label_by_v(v?: string, list?: ai_agent_option_item[]) {
        if (!v || !list?.length) return false;
        for (const i of list) {
            if (i.value === v) return true;
        }
        return false;
    }
}

export class ai_agent_item_dotenv extends ai_agent_option_item_extra {
    tool_call_max = 500; // 聊天循环最大次数
    // char_max = 12000; // 单轮请求字符最大数量，多了会截断
    // messages_current_max = 100; // 聊天消息最多发送最近的多少条去请求（这些设置更能节省token）
    allow_exec_cmd_directly = false; // 是否允许AI直接执行命令而不需要用户确认
    proxy_url?: string;
    open_pick_model?: boolean;
    max_recent_messages = 12; // 压缩后仍然完整保留的最近消息数
    compress_message_count = 16; // 当单个会话累计消息条数超过该值时，触发历史消息裁剪
    max_tool_content_chars = 200; // 历史消息中 tool 输出的最大字符数

    /** 当前模型是否具备图片理解能力（OpenAI 的 image_url 多模态格式）。
     *  开启后 read_image 工具才可用，且工具返回的图片会以 image_url 形式带进消息。
     *  默认开启（目前主流模型基本都支持）。 */
    image_understanding = true;

    /**
     * 命令环境变量，k-v 结构。
     * AI 通过内置命令工具（exec_cmd / exec_cmd_background）执行命令时，
     * 这些变量会覆盖到子进程的环境变量上。
     */
    command_env?: Record<string, string> = {};

    /** 是否允许 AI 通过 set_command_env 工具修改上面的 command_env */
    command_env_tool = false;

    /**
     * 是否在请求里带上 stream_options.include_usage。
     *
     * 开启后 OpenAI 风格的接口会在流末尾返回 usage 字段，
     * 其中包含 prompt_tokens_details.cached_tokens（命中缓存的输入 token）
     * 和 completion_tokens_details.reasoning_tokens（推理消耗的 token）。
     * 有这两个数据就不必再用 estimateTokenCount 估算，统计更准确。
     *
     * 注意：非 OpenAI 风格的接口（部分国产模型）传了可能报参数错误，
     * 所以默认关闭，由用户按自己的服务商决定是否开启。
     */
    usage_request_param = false;

    /** 是否关闭 token 数量统计。开启后不再估算 token，usage_stats 也不累加。 */
    close_token_count = false;

    /**
     * 请求体里额外合并的参数，k-v 结构。
     * 例如 temperature、top_p、thinking 等，直接并进发给模型的 JSON 请求体。
     * 供应商的 request_param 会覆盖全局的同名 key。
     */
    request_param?: Record<string, any> = {};
}

export const ai_agent_item_dotenv_default = `
# Maximum number of tool call rounds per chat
tool_call_max: 500

# Whether the AI may run commands directly without asking the user.
# Defaults to false, so every command needs manual confirmation.
# In workflow mode this is equivalent to true.
allow_exec_cmd_directly: false

# Optional proxy for model requests
# proxy_url: http://127.0.0.1:7890

# Optional list of endpoint urls
# options_agent_url_list:
#   - value: http://...
#     label: openai

# Optional list of api keys
# options_agent_key_list:
#   - value: sk-aaa
#     label: option1

# Optional list of models
# options_agent_model_list:
#   - value: gpt-5.5
#     label: gpt

# List of local prompt files, read and appended on every chat request
# options_local_file_path_prompt_list:
#   - /prompt/a.txt

# List of http urls, fetched with GET on every chat request and the response
# body is appended as prompt text
# options_http_get_prompt_list:
#   - http://127.0.0.1/prompt.txt

# Enable model switching, lets the AI pick which model to call next
# open_pick_model: false

# History trimming
max_recent_messages: 12
compress_message_count: 16
max_tool_content_chars: 200

# Whether to send stream_options.include_usage so the api returns usage data.
# When enabled, cached_tokens / reasoning_tokens are reported and token stats
# are more accurate. Non-OpenAI style endpoints may reject this parameter.
# usage_request_param: true

# Disable token counting (no estimation, usage_stats is not accumulated)
# close_token_count: true

# ===== Model type (request_type) =====
# Defaults to completions. Allowed values:
#   completions         standard chat completion (chat/completions)
#   images              image generation (images/generations)
#   audio_speech        text to speech (audio/speech)
#   audio_transcription speech to text (audio/transcriptions)
#   audio_translation   speech translation (audio/translations)
#   embeddings          embeddings (embeddings)
# request_type: completions

# ===== Tool mode (tool_mode) =====
# When enabled this model is loaded as a tool and can be called by the AI agent.
# Note: must not be true at the same time as "open".
# tool_mode: false

# ===== Image understanding (image_understanding) =====
# When enabled the read_image tool is registered and images are sent to the
# model as image_url multimodal content parts.
image_understanding: true

# ===== Command environment (command_env) =====
# Env vars applied to subprocesses when the AI runs the built-in command tools
# (exec_cmd / exec_cmd_background) and overrides the inherited environment.
# command_env:
#   NODE_ENV: production
#   HTTP_PROXY: http://127.0.0.1:7890

# Whether the AI may modify the command_env above through the set_command_env tool
command_env_tool: false

# ===== Request parameters (request_param) =====
# These k-v pairs are merged into the JSON request body sent to the model.
# Keys configured on the provider override the global ones, the rest are inherited.
request_param:
  stream: true
  thinking:
    type: disabled
`

/**
 * AI 全局配置（对所有供应商生效的「默认」设置）。
 * 每个供应商里的同名字段与这里是「合并 + 覆盖」关系，不是整段覆盖：
 * - sys_prompt：字符串拼接，全局在前、供应商在后
 * - yaml_env：YAML 文本，供应商整体覆盖全局，但其中的 request_param 是逐 key 合并
 */
export class ai_agent_global_setting {
    /** 全局系统提示词，会拼在所有供应商 prompt 的前面 */
    sys_prompt?: string;

    /** 全局额外参数（YAML 格式），字段定义见 ai_agent_item_dotenv */
    yaml_env?: string;
}

/**
 * 把「全局 + 供应商」的 sys_prompt 拼接起来。
 * 两段都有时用空行分隔；只有一段时直接返回那一段。
 */
export function merge_sys_prompt(global_prompt?: string, item_prompt?: string): string {
    const g = (global_prompt ?? '').trim();
    const i = (item_prompt ?? '').trim();
    if (!g) return i;
    if (!i) return g;
    return `${g}\n\n${i}`;
}

/**
 * 把「全局 + 供应商」的 request_param 合并成一个对象。
 * 供应商的同名 k 覆盖全局。
 */
export function merge_request_param(
    global_param?: Record<string, any>,
    item_param?: Record<string, any>,
): Record<string, any> {
    const result: Record<string, any> = {};
    for (const obj of [global_param, item_param]) {
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            Object.assign(result, obj);
        }
    }
    return result;
}

/**
 * 把全局配置合并进一个供应商配置，返回新的对象（不改原对象）。
 * - sys_prompt：字符串拼接（字段本身由调用方在解析 YAML 时合并）
 * - request_param：k-v 合并（供应商覆盖全局）
 * - yaml_env：整体覆盖，由调用方处理
 */
export function apply_global_config(item: ai_agent_Item, global_cfg?: ai_agent_global_setting): ai_agent_Item {
    if (!global_cfg) return item;
    return {
        ...item,
        sys_prompt: merge_sys_prompt(global_cfg.sys_prompt, item.sys_prompt),
    };
}

export class ai_mcp_server_item {
    name: string;
    open: boolean = false;
    note?: string;
    index?: number;
    transport: "stdio" | "http" = "stdio";
    command: string;
    args?: string;
    cwd?: string;
    env?: string = "";
    endpoint?: string = "";
    headers?: string = "";
    // stream?: boolean = false;
    // timeout_ms?: number;
}

export class ai_mcp_server_tool_item {
    runtime_name: string;
    tool_name: string;
    display_name: string;
    description?: string;
    input_schema?: any;
}

export class ai_mcp_server_tool_group {
    index: number;
    key: string;
    name: string;
    note?: string;
    transport: "stdio" | "http" = "stdio";
    open: boolean = false;
    loaded: boolean = false;
    tool_count: number = 0;
    tools: ai_mcp_server_tool_item[] = [];
    /** 加载状态：loading=加载中 success=加载成功 failed=加载失败 idle=未加载 */
    state?: "loading" | "success" | "failed" | "idle";
    error?: string;
}

export class ai_mcp_setting {
    list: ai_mcp_server_item[];
}

export class ai_system_prompt_item {
    prompt: string;
    note: string;
    index?: number;

    /**
     * 是否启用"LLM 编辑提示词"能力（开关）。
     * 用户选择了该系统提示词且本字段为 true 时，才会向 LLM 注册
     * `update_llm_prompt` 工具，允许 LLM 总结会话并写入本列表项的 `llm_prompt`。
     */
    llm_prompt_enable?: boolean;

    /**
     * LLM 编辑后的提示词内容。
     * 该字段是"初始终值"（用户在设置页可预填指导方向），
     * 并在 AI 通过 `update_llm_prompt` 工具总结会话后，将总结结果写回该字段。
     * 该内容归属本系统提示词列表项（全局保存），
     * 用户每次选择该系统提示词发起对话时都会读取并使用最新的内容。
     */
    llm_prompt?: string;

    /**
     * LLM 编辑提示词时遵循的规则说明（由用户编写）。
     * 例如："总结时不要超过 300 token"、"用简洁的项目要点记录" 等。
     * 该提示会被注入到 system prompt 和 update_llm_prompt 工具的 description 中。
     */
    llm_prompt_tip?: string;
}

/**
 * AI Agent 工具调用项
 */
export class ai_agent_tool_call_item {
    /** 工具名称 */
    tool_name: string;
    /** 工具显示名称（中文描述） */
    tool_display_name?: string;
    /** 传入的参数 */
    tool_args?: any;
    /** 工具执行结果 */
    tool_result?: string;
    /** 是否执行成功 */
    success: boolean;
    /** 错误消息（如果失败） */
    error?: string;
    /** 执行耗时（毫秒） */
    duration_ms?: number;
    tool_call_id: string
}

/**
 * AI Agent 消息角色类型
 */
export type AI_Agent_Role =
/** 系统消息，通常用于设定上下文、规则、系统指令等 */
    'system'
    /** 用户消息，表示用户输入或请求 */
    | 'user'
    /** 模型助手的回复消息，可能包含工具调用指令 */
    | 'assistant'
    /** 工具输出消息，表示模型调用工具后的结果 */
    | 'tool';

/**
 * 消息类型（内部使用，不参与发给 AI 的序列化）
 * - text：普通对话消息（默认）
 * - ask_user：AI 主动向用户提问，等待用户填写/选择后才继续
 */
export type ai_agent_message_type = 'text' | 'ask_user';

/** ask_user 输入项的类型 */
export type ai_agent_ask_field_type =
/** 单选：从 options 里选一个 */
    'select'
    /** 多选：从 options 里选多个 */
    | 'checkbox'
    /** 文本输入：自由填写 */
    | 'text';

/** ask_user 的单个输入项 */
export class ai_agent_ask_field {
    /** 字段标识，回答时按这个 key 回传给 AI */
    key: string;
    /** 展示给用户的标题 */
    label: string;
    /** 输入类型 */
    type: ai_agent_ask_field_type;
    /** select / checkbox 的候选项；text 类型忽略 */
    options?: string[];
    /** 是否必填 */
    required?: boolean;
    /** 输入框占位提示（text 类型用） */
    placeholder?: string;
    /** 是否多行文本（text 类型用） */
    multiline?: boolean;
}

/**
 * AI 主动向用户提问的消息体。
 * 用户回答后，答案会被整理成一条 tool 结果回给模型。
 */
export class ai_agent_ask_user {
    /** 本次提问的唯一 id */
    ask_id: string;
    /**
     * 交互类型：
     * - ask_user（默认）：AI 主动提问，用户填写后作为答案
     * - confirm_cmd：命令确认，用户允许/拒绝
     */
    kind?: "ask_user" | "confirm_cmd";
    /** 对话框标题（confirm_cmd 可为空） */
    title: string;
    /** 补充说明（可空） */
    description?: string;
    /** 需要用户填写的输入项列表（confirm_cmd 为空数组） */
    fields: ai_agent_ask_field[];
    /** confirm_cmd：待执行的命令 */
    cmd?: string;
    /**
     * 是否已经确认过。
     * 未确认（undefined/false）时前端渲染卡片、后端拒绝继续执行；
     * 用户点确认后由后端置为 true 并落盘。
     */
    confirmed?: boolean;
    /**
     * 用户的确认结果。
     * - confirm_cmd：'allow' 表示允许执行，'reject' 表示拒绝
     * - ask_user：用户的填写内容，按字段 key 组织
     */
    answer?: string | Record<string, any>;
}

export class ai_agent_message_attachment_item {
    name: string;
    mime_type?: string;
    size: number;
    kind?: "text" | "image" | "binary";
    content: string;
}

/**
 * 多模态内容项 - 文本类型
 */
export type ai_agent_content_text = {
    type: "text";
    text: string;
};

/**
 * 多模态内容项 - 图片类型（URL或base64）
 */
export type ai_agent_content_image = {
    type: "image_url";
    image_url: { url: string }; // todo 进行真实url 更省token
};


export type tool_call_type = {
    "id": string,
    "type": "function" | string,
    "function": {
        "name": string,
        "arguments": string
    }
}

/**
 * 多模态内容项
 */
export type ai_agent_content_part = ai_agent_content_text | ai_agent_content_image;

/**
 * 消息内容：可以是纯文本字符串，也可以是多模态内容数组
 */
export type ai_agent_content = string | ai_agent_content_part[]

export class ai_agent_message_item {
    // ai 能识别的字段
    role: AI_Agent_Role;
    content?: ai_agent_content;
    tool_call_id?: string;
    attachments?: ai_agent_message_attachment_item[];
    tool_calls?: tool_call_type[]

    /**
     * 消息类型，仅内部使用，不会序列化给 AI。
     * - 不填 / 'text'：普通对话消息
     * - 'ask_user'：AI 主动向用户提问，内容在 ask_user 字段里，前端渲染成确认对话框
     */
    message_type?: ai_agent_message_type;

    /** ask_user 类型的消息体（message_type === 'ask_user' 时有效） */
    ask_user?: ai_agent_ask_user;

    /**
     * 用户对某次交互（ask_user / confirm_cmd）的处理回执。
     * 只有 user 角色消息会带这个字段，用来把「用户点了哪个卡片、选了什么」
     * 结构化地告诉后端，避免靠解析用户消息文本去猜。
     */
    ask_answer?: {
        /** 对应的 ask_user.ask_id */
        ask_id: string;
        /** confirm_cmd 为 'allow' / 'reject'；ask_user 为填写内容 */
        answer: string | Record<string, any>;
    };
    // ============ 多模态结果字段（前端自判断） ============
    /** 图片生成结果（OpenAI 格式 images/generations 的 response.data） */
    images?: Array<{ url?: string; b64_json?: string; revised_prompt?: string }>;
    /** 音频数据（base64 或 URL） */
    audio?: { data?: string; url?: string; mime_type?: string };
    /** Embeddings 向量数据 */
    embeddings?: { data: Array<{ embedding: number[]; index: number }>; usage?: { total_tokens?: number } };


    // 临时用
    tool_call_ends?: ai_agent_tool_call_item[];
    // 不给 ai 给前端
    content_list?: ai_agent_message_item[];

    /** 预计算的 token 数（存储时写入，压缩判断时直接读） */
    token_count?: number;
    /** 网络中断标记（持久化到 session，恢复时该条 tool 结果不截断） */
    _interrupted?: boolean;
    /**
     * 本轮 AI 回复耗时（毫秒），仅 assistant 消息有值。
     * 计算方式：用户发送时刻 → AI 完全结束（含工具调用）时刻的差值。
     * 属前端展示字段，不应参与发给模型的上下文。
     */
    elapsed_ms?: number;
}

/** 获取消息内容的字符串表示（用于标题、存储、统计等场景） */
export function getContentAsString(content: ai_agent_content): string {
    if (typeof content === 'string') {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .map(part => part.type === 'text' ? part.text : `[图片]`)
            .join('\n');
    }
    return '';
}

/** 获取内容长度（用于字符统计） */
export function getContentLength(content: ai_agent_content): number {
    if (typeof content === 'string') {
        return content.length;
    }
    if (Array.isArray(content)) {
        return content.reduce((sum, part) => {
            const part_p = part
            if (part_p.type) {
                if (part_p.type === 'text') return sum + part_p.text.length;
                if (part_p.type === 'image_url') return sum + (part_p.image_url.url?.length ?? 0);
            }
            return sum;
        }, 0);
    }
    return 0;
}

export type ai_agent_message_list = ai_agent_message_item[];

export class ai_agent_chat_session_item {
    id: string;
    title: string;
    messages: ai_agent_message_item[] = [];
    summary: string = "";
    // 长期记忆
    long_term_memory: string = "";
    source?: "web" | "cli" | "robot_qq" | "robot_dingtalk" | "robot_wecom" | "robot_lark";
    created_at: number;
    updated_at: number;
    // token 消耗统计
    usage_stats?: ai_agent_usage_stats;
    // 系统提示词 ID（通过 index 标识），选择后随会话持久化，下次加载会话时自动选中
    sys_prompt_id?: string;

    /** 命令检测是否开启：开启后该会话执行命令不再弹确认框（自动允许） */
    cmd_auto_allow?: boolean;

    /**
     * 该会话对应的服务器工作目录（绝对路径）。
     * 隐藏字段：前端不强展示，通过会话设置弹框配置；
     * 聊天时作为 cwd 传给 AI（相对路径按此目录拼接，并作为 system prompt 里的“当前工作目录”）。
     */
    file_cwd_path?: string;

    /** 列表中的排序权重（越小越靠前），由用户拖动排序时写入 */
    sort_index?: number;
}

/** AI Agent token 消耗统计 */
export class ai_agent_usage_stats {

    /** AI 输出的总 token 数 */
    output_tokens: number = 0;
    // 最近一轮的
    recent_output_tokens: number = 0;
    /** AI 输入总 token 数 */
    input_tokens: number = 0;
    // 最近一轮的
    recent_input_tokens: number = 0;
    /** 对话轮次 */
    turns: number = 0;
}

export class ai_agent_chat_session_meta {
    id: string;
    title: string;
    message_count: number;
    summary?: string;
    long_term_memory?: string;
    source?: "web" | "cli" | "robot_qq" | "robot_dingtalk" | "robot_wecom" | "robot_lark";
    created_at: number;
    updated_at: number;
    usage_stats?: ai_agent_usage_stats;
    /** 命令检测是否开启（免确认） */
    cmd_auto_allow?: boolean;
    /** 该会话使用的系统提示词 id（不设置表示不使用） */
    sys_prompt_id?: string;
    /** 该会话的服务器工作目录（绝对路径），见 ai_agent_chat_session_item.file_cwd_path */
    file_cwd_path?: string;
    /**
     * 会话在列表中的排序权重（越小越靠前）。
     * 用户手动拖动排序时写入；未设置过的会话按 updated_at 兜底排序。
     */
    sort_index?: number;

    /** 会话是否正在执行 AI 聊天（动态标记，不持久化；用于前端显示“执行中”旋转动画） */
    running?: boolean;

    /** 会话属主名（仅超管「所有用户会话」视图由后端附加，普通列表无此字段） */
    owner_name?: string;

    /** 会话工作目录是否位于挂载内（动态标记，不持久化） */
    is_mount?: boolean;
}

// ============ 机器人配置 ============

/** 机器人平台类型 */
export type RobotPlatform = 'qq' | 'dingtalk' | 'wecom' | 'lark';

/** 单个机器人配置 */
export class ai_rebot_item {
    /** 稳定唯一标识，连接与增删改都按它定位，不受列表顺序影响 */
    uuid?: string;
    /** 机器人平台 */
    platform: RobotPlatform = 'qq';
    /** 机器人名称/备注 */
    name: string = '';
    /** 是否开启 */
    open: boolean = false;
    /** QQ机器人 appId / 钉钉 ClientId */
    appId: string = '';
    /** QQ机器人 clientSecret / 钉钉 ClientSecret */
    clientSecret: string = '';
    /** 备注 */
    note?: string;
    /** 索引 */
    index?: number;
    /** 运行时状态 */
        // _status?: 'connecting' | 'connected' | 'disconnected' | 'error';
    _status_msg?: string;
    user_id?: string;

    model_index?: string | number; // 使用指定模型编号
}

/** 机器人配置存储结构 */
export class ai_rebot_setting {
    list: ai_rebot_item[] = [];
}

// ============ 长期记忆 ============

/** 长期记忆设置 */
export class ai_long_term_memory_setting {
    /** 是否开启长期记忆 */
    open: boolean = false;
}

export class ai_chat_send_message {
    session_id: string;
    text?: string;
    /** 当前消息块在本次聊天中的序号（从 0 开始递增），前端用它区分不同气泡 */
    chunk_index?: number;
    message?: string;
    tool_call_ends?: ai_agent_tool_call_item[];
    once_messages_list?: ai_agent_message_item[];
    /**
     * 本轮是否是「确认后继续」的续跑。
     * 续跑时本轮数据不含上一轮补好的工具结果，前端不能拿它重建尾部气泡，
     * 应整份重载会话，否则工具卡片会消失。
     */
    is_continue?: boolean;
    _interrupted?: boolean;
    // 临时状态提示标记（正在调用/执行工具），前端据此覆盖显示而不追加正文
    notice?: boolean;
}
