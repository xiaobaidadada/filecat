import {define_tool} from "../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../ai_agent.tools";

export const pick_model_tool = define_tool({
    schema: {
        type: "function",
        function: {
            name: "pick_model",
            description: "当你调用了这个函数，下一次将由别的模型来回答用户，下一轮或者多轮对话中，会切换成别的模型",
            parameters: {
                type: "object",
                properties: {
                    max_call_num: {
                        type: "number",
                        description: "别的模型接下来回答用户的最大回答次数，默认为 1 调用一次"
                    },
                    model: {
                        type: "string",
                        description: "别的模型名称"
                    }
                },
                required: ["model"]
            }
        }
    },
    fn: async (
        ctx: Ai_agent_tool_ctx,
        {max_call_num, model}: {max_call_num: number; model: string},
    ) => {
        return `已经成功设置接下来要调用的模型为 ${model} 调用最大次数为 ${max_call_num}`
    },
    des: {
        get_name: () => "pick model",
        get_params: args => `pick model： ${args.model}`,
    },
});
