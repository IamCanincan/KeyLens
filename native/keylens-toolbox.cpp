// 三个小工具（watch / inject / keys）共用一个可执行文件。
//
// 它们各自只有几千行代码，静态链接 libc++ 后每个都有 0.6–0.8 MB，其中大半是
// 同一份运行时。合成一个 ELF 后运行时只留一份，模块体积少约 1 MB。
//
// 调用方式两种：
//   keylens-toolbox watch|inject|keys [args...]
//   （按 argv[0] 末段分派：脚本里用 ln -s 出来的旧名字也能直接跑）
// 分派时把 argv 前移一位，让各工具的 main 看到的还是老样子。

#include <cstdio>
#include <cstring>
#include <string>

int inject_main(int argc, char** argv);
int watch_main();  // keylens-watch.cpp 的入口不带参数
int keys_main(int argc, char** argv);

namespace {
const char* BaseName(const char* path) {
    const char* slash = strrchr(path, '/');
    return slash ? slash + 1 : path;
}

int Dispatch(const std::string& name, int argc, char** argv) {
    if (name == "inject" || name == "keylens-inject") return inject_main(argc - 1, argv + 1);
    if (name == "watch" || name == "keylens-watch") return watch_main();
    if (name == "keys" || name == "keylens-keys") return keys_main(argc - 1, argv + 1);
    return -1;
}
}  // namespace

int main(int argc, char** argv) {
    if (argc > 1) {
        const char* tool = argv[1];
        if (tool[0] != '-') {
            int rc = Dispatch(tool, argc, argv);
            if (rc >= 0) return rc;
        }
    }
    int rc = Dispatch(BaseName(argv[0]), argc, argv);
    if (rc >= 0) return rc;
    std::fprintf(stderr, "usage: keylens-toolbox watch|inject|keys [args...]\n");
    return 2;
}
