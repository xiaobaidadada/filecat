import {file_search_start} from "../../domain/file/search/file.search.worker";
import {start_ai_agent_agent} from "../../domain/ai_agent/ai_agent.worker";
import {tcp_file_sync_work_start} from "../../domain/net/file_sync/tcp.sync.worker";
// sqlite 数据库操作（注册 db_query 消息处理）
import "../../domain/database/db.worker";


// 子线程 - 文件搜索功能
file_search_start()

// 子线程 - token 估算（jieba 分词）
start_ai_agent_agent()

// tcp内网穿透后的文件同步
tcp_file_sync_work_start()

// 0拷贝传输大文件数据

