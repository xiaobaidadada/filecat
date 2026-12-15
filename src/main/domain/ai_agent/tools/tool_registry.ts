import {AgentTool} from "./ai_agent.tools";

import {read_file_tool, list_files_tool} from "./file/read";
import {edit_file_tool} from "./file/edit_file";
import {exec_cmd_tool} from "./command/exec_cmd";
import {http_request_tool} from "./http/http_request";
import {search_docs_tool} from "./doc/search_docs";
import {search_in_files_tool} from "./file/search_in_files";
import {create_fs_entry_tool} from "./file/create_fs_entry";
import {exec_cmd_background_tool} from "./command/exec_cmd_background";
import {list_background_processes_tool} from "./command/list_background_processes";
import {ask_user_tool} from "./command/ask_user";
import {get_background_process_output_tool} from "./command/get_background_process_output";
import {sleep_tool} from "./session/sleep.tools";
import {rename_file_tool} from "./file/rename_file";
import {pick_model_tool} from "./session/pick_next_model";
import {read_image_tool} from "./file/read_image";
import {kill_background_processes_tool} from "./command/kill_background_processes";
import {set_command_env_tool} from "./session/set_command_env";
import {mount_list_dir_tool} from "./file/mounts/common_file/list_dir";
import {mount_read_file_tool} from "./file/mounts/common_file/read_file";
import {mount_write_file_tool} from "./file/mounts/common_file/write_file";
import {mount_mkdir_tool} from "./file/mounts/common_file/mkdir";
import {mount_remove_tool} from "./file/mounts/common_file/remove";
import {mount_move_tool} from "./file/mounts/common_file/move";
import {mount_copy_tool} from "./file/mounts/common_file/copy";
import {command_start_tool} from "./file/mounts/ssh/command_start";
import {command_read_tool} from "./file/mounts/ssh/command_read";
import {command_write_tool} from "./file/mounts/ssh/command_write";
import {command_stop_tool} from "./file/mounts/ssh/command_stop";
import {filecat_command_tool} from "./file/mounts/filecat/command";
import {filecat_command_bg_tool} from "./file/mounts/filecat/command_bg";
import {filecat_command_list_tool} from "./file/mounts/filecat/command_list";
import {filecat_command_output_tool} from "./file/mounts/filecat/command_output";
import {filecat_command_kill_tool} from "./file/mounts/filecat/command_kill";
import {update_llm_prompt_tool} from "./session/update_llm_prompt";

/** 全部内置工具的注册表，key 即工具名 */
export const Ai_agentTools: Record<string, AgentTool> = (() => {
    const all: AgentTool[] = [
        read_file_tool, list_files_tool, edit_file_tool,
        exec_cmd_tool, exec_cmd_background_tool,
        list_background_processes_tool, get_background_process_output_tool, kill_background_processes_tool,
        ask_user_tool, search_docs_tool, http_request_tool, search_in_files_tool,
        create_fs_entry_tool, sleep_tool, rename_file_tool, pick_model_tool, read_image_tool,
        set_command_env_tool,
        mount_list_dir_tool, mount_read_file_tool, mount_write_file_tool,
        mount_mkdir_tool, mount_remove_tool, mount_move_tool, mount_copy_tool,
        command_start_tool, command_read_tool, command_write_tool, command_stop_tool,
        filecat_command_tool, filecat_command_bg_tool, filecat_command_list_tool,
        filecat_command_output_tool, filecat_command_kill_tool,
        update_llm_prompt_tool,
    ];
    const map: Record<string, AgentTool> = {};
    for (const tool of all) map[tool.name] = tool;
    return map;
})();

/** 工具名联合类型 */
export type Ai_agentTools_type =
    | "read_file"
    | "list_files"
    | "edit_file"
    | "exec_cmd"
    | "exec_cmd_background"
    | "list_background_processes"
    | "ask_user"
    | "get_background_process_output"
    | "search_docs"
    | "http_request"
    | "search_in_files"
    | "create_fs_entry"
    | "sleep"
    | "rename_file"
    | "pick_model"
    | "read_image"
    | "kill_background_processes"
    | "set_command_env"
    | "mount_list_dir"
    | "mount_read_file"
    | "mount_write_file"
    | "mount_mkdir"
    | "mount_remove"
    | "mount_move"
    | "mount_copy"
    | "command_start"
    | "command_read"
    | "command_write"
    | "command_stop"
    | "filecat_command"
    | "filecat_command_bg"
    | "filecat_command_list"
    | "filecat_command_output"
    | "filecat_command_kill"
    | "update_llm_prompt";
