// Watches servicemanager for the keystore service and injects the KeyLens
// software KeyMint after keystore2 (re)registers.  Event-driven: no polling.

#include <android/binder_manager.h>
#include <android/binder_process.h>
#include <android/log.h>
#include <sys/inotify.h>
#include <sys/wait.h>
#include <unistd.h>
#include <cerrno>
#include <limits.h>

#include <condition_variable>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <mutex>
#include <string>
#include <thread>

#define TAG "KeyLensWatch"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

static std::mutex g_mu;
static std::condition_variable g_cv;
static bool g_pending = false;

static std::string run(const char* cmd) {
  std::string out;
  FILE* f = popen(cmd, "r");
  if (!f) return out;
  char buf[128];
  while (fgets(buf, sizeof(buf), f)) out += buf;
  pclose(f);
  while (!out.empty() && (out.back() == '\n' || out.back() == '\r' || out.back() == ' ')) out.pop_back();
  return out;
}

static bool injected(pid_t pid) {
  std::ifstream f("/proc/" + std::to_string(pid) + "/maps");
  std::string line;
  while (std::getline(f, line)) {
    if (line.find("kl-keylens") != std::string::npos) return true;
  }
  return false;
}

static std::string SelfDir() {
  char exe[PATH_MAX];
  ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
  if (n <= 0) return "/data/adb/modules/keylens/bin";
  exe[n] = 0;
  std::string p(exe);
  size_t a = p.rfind('/');
  if (a != std::string::npos) p.resize(a);
  return p;
}

static void inject_once() {
  std::string ps = run("pidof keystore2");
  if (ps.empty()) { LOGI("keystore2 not up yet"); return; }
  pid_t pid = static_cast<pid_t>(atoi(ps.c_str()));
  if (pid <= 0) return;
  if (injected(pid)) { LOGI("already injected pid=%d", pid); return; }
  // 交给 core 做：它会先把模块库同步到 keystore 目录（注入成功后立刻 unlink），
  // 再跑注入器。直接调注入器会在「库文件已删」的状态下失败。
  std::string core = SelfDir() + "/keylens-core";
  if (access(core.c_str(), X_OK) != 0) {
    LOGE("keylens-core missing at %s", core.c_str());
    return;
  }
  for (int attempt = 0; attempt < 3; ++attempt) {
    LOGI("boot late for pid=%d attempt=%d", pid, attempt + 1);
    std::string cmd = "'" + core + "' boot late >/dev/null 2>&1";
    pid_t child = fork();
    if (child == 0) {
      execl("/system/bin/sh", "sh", "-c", cmd.c_str(), static_cast<char*>(nullptr));
      _exit(127);
    }
    if (child < 0) { LOGE("fork failed"); return; }
    int status = 0;
    waitpid(child, &status, 0);
    LOGI("boot late exit=%d", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
    if (injected(pid)) return;
    std::this_thread::sleep_for(std::chrono::seconds(1));
  }
}

// keybox 到期后的自动恢复：hook 侧只记日志、不动路由（见 keymint_hook.cpp 的 WatchExpiry），
// 换箱得由 core 来做。这里每 5 分钟看一次池状态：生效箱过期、且池里还有没过期的备用箱时，
// 跑一次 boot late 让 prune/apply_selection 换过去；没有备用箱就什么都不做（换不了）。
static void WatchKeyboxExpiry() {
  std::string core = SelfDir() + "/keylens-core";
  if (access(core.c_str(), X_OK) != 0) {
    LOGE("keylens-core missing at %s", core.c_str());
    return;
  }
  auto last_try = std::chrono::steady_clock::now() - std::chrono::hours(24);
  for (;;) {
    std::this_thread::sleep_for(std::chrono::minutes(5));
    std::string cmd = "'" + core + "' keybox-pool 2>/dev/null";
    std::string out = run(cmd.c_str());
    if (out.find("\"expired\":true") == std::string::npos) continue;
    if (out.find("\"spare_ready\":true") == std::string::npos) continue;
    auto now = std::chrono::steady_clock::now();
    if (now - last_try < std::chrono::minutes(30)) continue;
    last_try = now;
    LOGI("keybox expired and the pool has a usable spare; rotating");
    std::string boot = "'" + core + "' boot late >/dev/null 2>&1";
    pid_t child = fork();
    if (child == 0) {
      execl("/system/bin/sh", "sh", "-c", boot.c_str(), static_cast<char*>(nullptr));
      _exit(127);
    }
    if (child < 0) { LOGE("fork failed"); continue; }
    int status = 0;
    waitpid(child, &status, 0);
    LOGI("keybox rotate boot late exit=%d", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  }
}

static void RefreshTargets() {
  std::string bin = SelfDir();
  std::string base = "/data/adb/modules/keylens";
  size_t a = bin.rfind('/');
  if (a != std::string::npos) base = bin.substr(0, a);
  std::string cmd = "'" + base + "/bin/keylens-core' targets refresh >/dev/null 2>&1";
  pid_t child = fork();
  if (child == 0) {
    execl("/system/bin/sh", "sh", "-c", cmd.c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  if (child > 0) {
    int status = 0;
    waitpid(child, &status, 0);
    LOGI("target refresh rc=%d", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  }
}

static void WatchPackages() {
  int fd = inotify_init1(IN_CLOEXEC);
  if (fd < 0) { LOGE("inotify init for packages.list failed"); return; }
  // packages.list 由系统以「临时文件 + rename」或就地写入两种方式落盘；
  // 元数据变化（touch/chmod）不算名单变化，所以不订阅 IN_ATTRIB。
  if (inotify_add_watch(fd, "/data/system", IN_CLOSE_WRITE | IN_MOVED_TO) < 0) {
    LOGE("inotify watch for /data/system failed");
    close(fd);
    return;
  }
  // 去抖基线不能取 time_point::min()：now - min 会在 int64 纳秒上溢出成负数，
  // 第一个事件就被当成「1 秒内重复」丢掉，而且 last 永不更新、之后全被丢。
  auto last = std::chrono::steady_clock::now() - std::chrono::seconds(2);
  alignas(struct inotify_event) char buf[4096];
  for (;;) {
    ssize_t n = read(fd, buf, sizeof(buf));
    if (n < 0) {
      if (errno == EINTR) continue;
      break;
    }
    bool hit = false;
    for (char* p = buf; p < buf + n;) {
      auto* ev = reinterpret_cast<struct inotify_event*>(p);
      if (ev->len > 0 && std::strcmp(ev->name, "packages.list") == 0) hit = true;
      p += sizeof(struct inotify_event) + ev->len;
    }
    if (!hit) continue;
    auto now = std::chrono::steady_clock::now();
    // 装/更新应用会连着写好几次 packages.list，1 秒去抖太短（一次安装风暴能触发
    // 四五轮完整 refresh）；3 秒足够吸收突发，又不会让用户等太久看到新应用进名单。
    if (now - last < std::chrono::seconds(3)) continue;
    last = now;
    LOGI("packages.list changed; refreshing targets");
    RefreshTargets();
  }
  close(fd);
}

static void onRegister(const char* instance, AIBinder* registered, void*) {
  LOGI("service registered: %s", instance ? instance : "(null)");
  if (registered) AIBinder_decStrong(registered);
  {
    std::lock_guard<std::mutex> lk(g_mu);
    g_pending = true;
  }
  g_cv.notify_one();
}

int main() {
  std::thread(WatchPackages).detach();
  std::thread(WatchKeyboxExpiry).detach();
  ABinderProcess_setThreadPoolMaxThreadCount(1);
  ABinderProcess_startThreadPool();
  std::thread worker([] {
    for (;;) {
      std::unique_lock<std::mutex> lk(g_mu);
      g_cv.wait(lk, [] { return g_pending; });
      g_pending = false;
      lk.unlock();
      inject_once();
    }
  });
  worker.detach();
  auto* reg = AServiceManager_registerForServiceNotifications(
      "android.system.keystore2.IKeystoreService/default", onRegister, nullptr);
  if (!reg) {
    LOGE("service notification registration failed");
    return 1;
  }
  LOGI("watching keystore service");
  // 开机时 service.sh 已经注入过一次；这里再补一次，覆盖 watcher 独立重启
  // / 通知注册成功但那一次注入失败的情况。
  {
    std::lock_guard<std::mutex> lk(g_mu);
    g_pending = true;
  }
  g_cv.notify_one();
  ABinderProcess_joinThreadPool();
  return 0;
}
