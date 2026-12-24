import {ThreadsMain} from "../threads.main";
import {BinFileUtil} from "../../domain/bin/bin.file.util";


export const ThreadsFilecat = new ThreadsMain()

export function start_worker_threads() {
    // is_running 可能残留为 true 而 worker_threads 已被清空，以实际线程数判断
    if (ThreadsFilecat.is_running && ThreadsFilecat.worker_count > 0) {
        return;
    }
    const file_p = __filename.endsWith('.ts') ?  BinFileUtil.get_bin_path('threads.work.filecat.ts')
        : BinFileUtil.get_bin_path('threads.work.filecat.js')
    ThreadsFilecat.start_worker_threads(file_p)
}
