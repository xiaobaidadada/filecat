import {ai_agentService} from "../../ai_agent.service";
import {define_tool} from "../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../ai_agent.tools";

export const search_docs_tool = define_tool({
    schema: {
    type: "function",
    function: {
        name: "search_docs",
        description: "在本地知识库中搜索相关文档，根据关键词返回最匹配的文件内容",
        parameters: {
            type: "object",
            properties: {
                keywords: {
                    type: "array",
                    items: {
                        type: "string"
                    },
                    description: "用于搜索知识库的关键词列表，keywords每个元素都是一个词而不是一句话"
                }
            },
            required: ["keywords"]
        }
    }
},
    fn: async (
    ctx: Ai_agent_tool_ctx,
    { keywords }: { keywords: string[] },
) => {
    return ai_agentService.search_docs({keywords})
},
    des: {
        get_name: () => "search docs",
        get_params: args => `keys： ${args.keywords?.join(" ")}`,
    },
});
