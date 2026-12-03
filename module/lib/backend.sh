#!/system/bin/sh
#=============================================================================
# lib/backend.sh - 后端探测、后端写入、模块描述、同步入口
#
# 后端（Tricky Store / TEE Simulator / OhMyKeymint 互斥；多于一个启用时模块直接停止）：
#   teesim -> /data/adb/teesim/config.json        仅替换 profiles.default.apps
#   tricky -> /data/adb/tricky_store/target.txt   整体重写为纯包名列表
#   omk    -> /data/misc/keystore/omk/injector.toml  仅替换 scoop 数组（config.toml 不碰）
#   写入实现：awk 那十九份是**参照实现**，放在 tests/fixtures/backends（不随模块发布）；
#   tricky 的 shell 实现仍在 backends/tricky.sh。运行期由 KL_PATCH_DIR 解析，见 use_backend。
#=============================================================================

# ---------- 模块探测 ----------
# 说明：按 /data/adb/modules 下的模块 id（目录名）判定：
#       Tricky Store / Tricky Store OSS 的模块 id 为 tricky_store
#       TEE Simulator 的模块 id 为 teesim
#       带 disable 标记表示被管理器停用，不计入；TEE Simulator 安装时会停用旧的
#       Tricky Store，因此这种“已停用的残留目录”不算冲突。
# 用法：teesim_active / tricky_active
# 返回：0=已安装且启用 1=未安装或已停用
teesim_active() {
    [ -d "$TEESIM_MODULE" ] && [ ! -f "$TEESIM_MODULE/disable" ]
}

tricky_active() {
    [ -d "$TRICKY_MODULE" ] && [ ! -f "$TRICKY_MODULE/disable" ]
}

omk_active() {
    [ -d "$OMK_MODULE" ] && [ ! -f "$OMK_MODULE/disable" ]
}

# ---------- 后端冲突 ----------
# 说明：三个后端互斥；同时启用多于一个时不做任何处理，直接停止模块。
#       各入口据此中止自身流程。
# 用法：backends_conflict
# 返回：0=多于一个启用 1=未冲突
backends_conflict() {
    local n=0
    teesim_active && n=$((n + 1))
    tricky_active && n=$((n + 1))
    omk_active   && n=$((n + 1))
    [ "$n" -gt 1 ]
}

# 冲突时的统一提示文案（各入口共用）
KL_CONFLICT_MSG="检测到多个密钥库后端同时启用（Tricky Store / TEE Simulator / OhMyKeymint），模块停止运行（请只保留一个）"

# ---------- 后端装载 ----------
# 说明：把运行期变量指向指定后端，并按需加载其写入实现。
# 用法：use_backend <teesim|tricky> <模块目录>
use_backend() {
    local mdir="$2"

    # awk 参照实现不随模块发布（19 份都在仓库的 tests/fixtures/backends 里当对拍参照）。
    # 解析顺序：① 模块目录里还有 awk（老的安装，或真机台子把参照推进了 A/B 树）→ 用它；
    # ② 仓库布局里的 tests/fixtures/backends（只有从仓库跑台子时存在）；
    # ③ 两个都没有 → 仍指向模块目录，各命令照旧报「缺少 X.awk」：那意味着这台设备上
    #    既没有 awk 也没有可执行的 bin/keylens，命令层本来就没有能跑的实现。
    if [ -z "${KL_PATCH_DIR:-}" ]; then
        if ls "$mdir"/backends/*.awk >/dev/null 2>&1; then
            KL_PATCH_DIR="$mdir/backends"
        elif [ -d "$mdir/../tests/fixtures/backends" ]; then
            KL_PATCH_DIR="$mdir/../tests/fixtures/backends"
        else
            KL_PATCH_DIR="$mdir/backends"
        fi
    fi

    KL_PATCH="$KL_PATCH_DIR/teesim.awk"

    if [ "$1" = "teesim" ]; then
        KL_BACKEND="teesim"
        KL_DIR="$TEESIM_DIR"
        TARGET_FILE="$TEESIM_CONFIG"
        AWK_CMD=$(find_awk)
    elif [ "$1" = "omk" ]; then
        KL_BACKEND="omk"
        # 状态寄生在 OMK 自己的状态目录（.kl_* 前缀不会和它的 pid/restart 撞名）
        KL_DIR="$OMK_STATE_DIR"
        TARGET_FILE="$OMK_INJECTOR"
        KL_PATCH="$KL_PATCH_DIR/omk.awk"
        AWK_CMD=$(find_awk)
        mkdir -p "$KL_DIR" 2>/dev/null
    else
        KL_BACKEND="tricky"
        KL_DIR="$TSTORE_DIR"
        TARGET_FILE="$TSTORE_DIR/target.txt"
        # target.txt 现在要解析注释与 ?/! 后缀，和另外两个后端一样需要 awk
        AWK_CMD=$(find_awk)
        # 仅在选用该后端时加载其写入实现，避免无用开销
        if [ -f "$mdir/backends/tricky.sh" ]; then
            . "$mdir/backends/tricky.sh"
        else
            log_warn "缺少后端脚本 backends/tricky.sh"
        fi
    fi

    # 状态：上次成功同步时见到的「已装第三方」+ 历次写进去的并集（ever）。
    # 由 build_app_list 写到 *.new，再由 sync_* 在**写入成功后**提交；
    # 失败不推进，否则那次卸载事件会被当成"已经处理过"而永远漏掉。
    ST_INSTALLED="$KL_DIR/.kl_installed_last"
    ST_INSTALLED_NEW="$KL_DIR/.kl_installed.new"
    ST_EVER="$KL_DIR/.kl_ever"
    ST_EVER_NEW="$KL_DIR/.kl_ever.new"
}

# ---------- 当前目标文件里有哪些包名 ----------
# 说明：只读，给"保留人工条目"用。读不到就输出空（调用方按"文件里什么都没有"处理）。
# 参照 awk 自阶段 5 起不随模块发布（正式实现是 bin/keylens，见 docs/AWK-REMOVAL.md）。
# 缺参照时**必须报错，不许交出空结果**：静默的空 = 界面把"读不到"画成"名单是空的"，
# 而「立即同步一次」在 shell 层允许把"读到空"当真处理（KL_EMPTY_OK=1）。
# 真机上叠了三层才变成事故：`awk -f 不存在的脚本` 退 2 → stderr 被 `2>/dev/null` 吞 →
# 分派又不看命令的退码 ⇒ "名单 0 条 + 成功"。这里管住中间那一层。
# 用法：kl_ref_ok <脚本名…>   → 0 全在 / 2 缺（并往 stderr 说清缺哪个、该怎么办）
kl_ref_ok() {
    local _d="${KL_PATCH%/*}" _f _miss=""
    if [ -z "$_d" ] || [ ! -d "$_d" ]; then
        echo "回退实现不可用：找不到参照目录（这一版的正式实现是 bin/keylens，请重装完整包）" >&2
        return 2
    fi
    for _f in "$@"; do
        [ -f "$_d/$_f" ] || _miss="$_miss$_f "
    done
    [ -n "$_miss" ] || return 0
    echo "回退实现缺少参照脚本：$_miss—— 这一版的正式实现是 bin/keylens，请重装完整包" >&2
    return 2
}

# 名单条数。**读不到时退 2、不返回 0** —— 0 的含义是"名单真的是空的"，
# 两者混起来就会把"回退实现坏了"报成"你一条都没加"。
# 用法：target_count   → stdout：条数
target_count() {
    local _l
    _l=$(current_target_apps 2>/dev/null) || return 2
    printf '%s\n' "$_l" | sed '/^[[:space:]]*$/d' | wc -l | tr -d ' '
}

# 用法：current_target_apps
current_target_apps() {
    [ -f "$TARGET_FILE" ] || return 0
    # 三条分支都必须"缺参照就报错"：这里以前是 `|| return 0`，配合 awk 的退码被分派吞掉，
    # 真机上（发布包不带 awk）交出的就是"名单 0 条 + 成功"。
    if [ "$KL_BACKEND" = "teesim" ]; then
        [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
        [ -n "$AWK_CMD" ] || { echo "回退实现找不到 awk 命令 —— 这一版的正式实现是 bin/keylens，请重装完整包" >&2; return 2; }
        kl_ref_ok teesim_list.awk || return 2
        $AWK_CMD -f "${KL_PATCH%/*}/teesim_list.awk" "$TARGET_FILE" 2>/dev/null
    elif [ "$KL_BACKEND" = "omk" ]; then
        [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
        [ -n "$AWK_CMD" ] || { echo "回退实现找不到 awk 命令 —— 这一版的正式实现是 bin/keylens，请重装完整包" >&2; return 2; }
        kl_ref_ok omk_list.awk || return 2
        $AWK_CMD -f "${KL_PATCH%/*}/omk_list.awk" "$TARGET_FILE" 2>/dev/null
    else
        # Tricky Store OSS：行内 # 注释、?/! 模式后缀都按它自己的解析规则处理；
        # 同一个包名出现多次时后出现的模式生效（与它的 Map 一致）。
        [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
        [ -n "$AWK_CMD" ] || { echo "回退实现找不到 awk 命令 —— 这一版的正式实现是 bin/keylens，请重装完整包" >&2; return 2; }
        kl_ref_ok tricky_list.awk || return 2
        $AWK_CMD -f "${KL_PATCH%/*}/tricky_list.awk" "$TARGET_FILE" 2>/dev/null
    fi
}

# ---------- 后端探测 ----------
# 说明：优先按已启用模块判定；都没有时，回退到配置文件判定
#       （兼容未装模块但已存在 teesim 配置的场景）。
# 用法：detect_backend <模块目录>
detect_backend() {
    if teesim_active; then
        use_backend teesim "$1"
    elif tricky_active; then
        use_backend tricky "$1"
    elif omk_active; then
        use_backend omk "$1"
    elif [ -f "$TEESIM_CONFIG" ]; then
        use_backend teesim "$1"
    else
        use_backend tricky "$1"
    fi
}

# ---------- 命令层显式后端（P3.3） ----------
# 说明：`backend=<id>` 是参数最前面的可选整段，与载荷之间隔一个空格：
#         targets backend=teesim
#         restore-apps backend=omk com.a,com.b
#       不给就保持旧行为（按 detect_backend 的探测结果）。未知 id 直接报错 ——
#       静默回落到探测结果，会让人以为写进了别家的名单。
# 用法：kl_split_backend <原始参数>
#   成功：KL_ARG_BACKEND=选中的 id（没给时为空）、KL_ARG_REST=去掉前缀后的参数，返回 0
#   失败：已打印原因，返回 1
kl_split_backend() {
    KL_ARG_BACKEND=""
    KL_ARG_REST="$1"
    case "$1" in
        backend=*) ;;
        *) return 0 ;;
    esac
    local rest id
    rest="${1#backend=}"
    case "$rest" in
        *" "*) id="${rest%% *}"; KL_ARG_REST="${rest#* }" ;;
        *)     id="$rest"; KL_ARG_REST="" ;;
    esac
    case "$id" in
        tricky|teesim|omk) KL_ARG_BACKEND="$id" ;;
        *) echo "未知后端：$id（可用：tricky / teesim / omk）" >&2; return 1 ;;
    esac
}

# 说明：按参数里的 backend= 选后端；没给就走 detect_backend（旧行为）。
# 用法：kl_bind_backend <原始参数>；返回 1=参数里的后端名不认识（已报错）
kl_bind_backend() {
    kl_split_backend "$1" || return 1
    if [ -n "$KL_ARG_BACKEND" ]; then
        use_backend "$KL_ARG_BACKEND" "$MODDIR"
    else
        detect_backend "$MODDIR"
    fi
}

# 说明：把一批包名并入 ever；由「加入/恢复」在持锁时调用，保证下一轮 excluded
#       仍认得出它们。只影响界面标签，失败静默，不影响名单本身。
# 用法：ever_add_list <每行一个包名的文件>
ever_add_list() {
    local list="$1" tmp

    [ -n "${ST_EVER:-}" ] || return 0
    [ -f "$list" ] || return 0
    tmp="${ST_EVER}.tmp.$$"
    { cat "$ST_EVER" 2>/dev/null; sed '/^[[:space:]]*$/d' "$list"; } \
        | sort -u > "$tmp" 2>/dev/null \
        && mv -f "$tmp" "$ST_EVER" 2>/dev/null
    rm -f "$tmp" 2>/dev/null
    chmod 600 "$ST_EVER" 2>/dev/null
    return 0
}

# ---------- 把一批包名加入目标文件 ----------
# 说明：界面单条「+」与批量「加入」共用；一次写入，只动 apps 数组 / target.txt /
#       scoop，其余原样保留。调用方必须先 detect_backend 并持有 webui_lock。
# 用法：add_target_apps <每行一个包名的文件>
# 返回：0=至少加入一个 1=这些包本来都在 2=失败
add_target_apps() {
    local list="$1" cur dir out status rc=2 _cta
    [ -f "$list" ] || return 2

    # 基线读不到就**不写**：这一行以前是 `cur=$(current_target_apps 2>/dev/null | sed …)`，
    # 管道最后的 sed 退 0 ⇒ awk 缺参照时 cur 是空串，而下面把 cur 当"名单原本是这样"，
    # 一次「加入一个应用」就会把整份名单重写成只剩新加的那一条。
    # 空名单（真的 0 条）与读不到是两件事：前者继续走，后者退 2。
    local _cta
    _cta=$(current_target_apps) || return 2
    cur=$(printf '%s\n' "$_cta" | sed '/^[[:space:]]*$/d')
    dir="${KL_DIR}/.kl_restore.$$"
    mkdir -p "$dir" 2>/dev/null || return 2
    printf '%s\n' "$cur" | sed '/^$/d' | sort -u > "$dir/cur" 2>/dev/null
    sed '/^[[:space:]]*$/d' "$list" | sort -u > "$dir/req" 2>/dev/null
    # 判重按基础包名：Tricky 的 pkg? / TEESim 的 pkg@10 已经代表这个应用在名单里，
    # 不能再追加一条裸 pkg（Tricky 会变成同包两个模式，TEESim 会重复覆盖）。
    # 用 FILENAME 而不是 NR==FNR：cur 为空时，第二个文件的第一条记录会让
    # NR==FNR 仍为真，把新包名当成"已在名单"吞掉（实测：文件不存在时返回 1）。
    ${AWK_CMD:-awk} -v backend="${KL_BACKEND:-tricky}" '
        FILENAME == ARGV[1] {
            tok = $0; b = tok
            if (backend == "tricky") { if (b ~ /[?!]$/) b = substr(b, 1, length(b) - 1) }
            else if (backend == "teesim") { if (b ~ /^uid:/) b = ""; else sub(/@[0-9]+$/, "", b) }
            exact[tok] = 1
            if (b != "") base[b] = 1
            next
        }
        {
            tok = $0; b = tok
            if (backend == "tricky") { if (b ~ /[?!]$/) b = substr(b, 1, length(b) - 1) }
            else if (backend == "teesim") { if (b ~ /^uid:/) b = ""; else sub(/@[0-9]+$/, "", b) }
            if (tok == "" || (tok in exact)) next
            if (b != "" && (b in base)) {
                # TEESim 的 @用户 是独立作用域，可以与该包的裸条目并存（撤销要用）；
                # Tricky 的模式与裸包名互斥（同一个 Map 键），其余情况按已存在处理。
                if (!(backend == "teesim" && tok ~ /@[0-9]+$/)) next
            }
            print tok
            exact[tok] = 1
            if (b != "") base[b] = 1
        }
    ' "$dir/cur" "$dir/req" > "$dir/new" 2>/dev/null
    if [ ! -s "$dir/new" ]; then
        rm -rf "$dir" 2>/dev/null
        return 1
    fi
    { cat "$dir/cur"; cat "$dir/new"; } | sort -u > "$dir/combo" 2>/dev/null

    if [ "$KL_BACKEND" = "omk" ]; then
        [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
        if [ -n "$AWK_CMD" ] && [ -f "$KL_PATCH" ] && [ -f "$TARGET_FILE" ]; then
            omk_write_list "$dir/combo"; rc=$?
        fi
    elif [ "$KL_BACKEND" = "teesim" ]; then
        [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
        if [ -n "$AWK_CMD" ] && [ -f "$KL_PATCH" ] && [ -f "$TARGET_FILE" ]; then
            $AWK_CMD -v listfile="$dir/combo" -v statusfile="$dir/status" \
                -f "$KL_PATCH" "$TARGET_FILE" > "$dir/out" 2>/dev/null
            if [ "$(cat "$dir/status" 2>/dev/null)" = "ok" ] && [ -s "$dir/out" ]; then
                chmod 600 "$dir/out" 2>/dev/null
                chown root:root "$dir/out" 2>/dev/null
                mv -f "$dir/out" "$TARGET_FILE" 2>/dev/null && rc=0
            fi
        fi
    else
        if [ -f "$TARGET_FILE" ]; then
            {
                cat "$TARGET_FILE"
                [ -s "$TARGET_FILE" ] && [ -n "$(tail -c 1 "$TARGET_FILE" 2>/dev/null)" ] && echo
                cat "$dir/new"
            } > "$dir/out" 2>/dev/null || { rm -rf "$dir" 2>/dev/null; return 2; }
            chmod 644 "$dir/out" 2>/dev/null
            mv -f "$dir/out" "$TARGET_FILE" 2>/dev/null && rc=0
        fi
    fi

    if [ "$rc" = 0 ]; then
        entries_to_bases "$dir/new" > "$dir/newbase" 2>/dev/null
        ever_add_list "$dir/newbase"
    fi
    rm -rf "$dir" 2>/dev/null
    return "$rc"
}

# 说明：单条包名是上面那个函数的薄包装（界面「+」用）。
# 用法：add_target_app <包名>
# 返回：0=已加入 1=本来就在 2=失败
add_target_app() {
    local f="${KL_DIR}/.kl_restore.one.$$" rc

    mkdir -p "${f%/*}" 2>/dev/null
    printf '%s\n' "$1" > "$f" 2>/dev/null || { rm -f "$f" 2>/dev/null; return 2; }
    add_target_apps "$f"; rc=$?
    rm -f "$f" 2>/dev/null
    return "$rc"
}

# ---------- 从目标文件里移出一批包名 ----------
# 说明：只删请求里的包名；其余条目、注释与格式保持原样。目标名单不允许清空：
#       生成空列表会与守护进程的空列表保护混在一起，界面会一直显示写入失败，
#       用户也看不出「我确实删光了」和「读取失败」的区别。
# 用法：remove_target_apps <每行一个包名的文件>
# 返回：0=至少移出一个 1=这些包本来都不在 2=失败 3=会清空名单
remove_target_apps() {
    local list="$1" cur dir removed rc=2

    KL_REMOVED_LIST=""
    [ -f "$list" ] || return 2
    [ -f "$TARGET_FILE" ] || return 2
    [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
    [ -n "$AWK_CMD" ] || return 2

    # 读取失败（文件损坏、定位不到数组）不能当成「名单是空的」：
    # 否则会返回 1「本来就不在」，把一次失败伪装成成功。
    if ! cur=$(current_target_apps 2>/dev/null); then
        return 2
    fi
    cur=$(printf '%s\n' "$cur" | sed 's/\r$//' | sed '/^[[:space:]]*$/d')

    dir="${KL_DIR}/.kl_remove.$$"
    mkdir -p "$dir" 2>/dev/null || return 2
    printf '%s\n' "$cur" | sed '/^$/d' > "$dir/cur" 2>/dev/null
    sed '/^[[:space:]]*$/d' "$list" | sort -u > "$dir/req" 2>/dev/null

    # 实际被移出的条目（去重、保留原顺序），界面「撤销」用它精确恢复；
    # 不能用界面勾选的那一份：列表可能已经刷新过，勾选里可能夹着已不在文件里的包。
    # Tricky 的模式同属一个应用（它内部按包名存 Map），所以按基础包名匹配；
    # TEESim 的 pkg@10 是一个独立作用域，按 token 精确匹配，避免误删同包的其他用户。
    if ! $AWK_CMD -v backend="${KL_BACKEND:-tricky}" -v removedfile="$dir/removed" '
        FILENAME == ARGV[1] {
            tok = $0; b = tok
            if (backend == "tricky") { if (b ~ /[?!]$/) b = substr(b, 1, length(b) - 1) }
            else if (backend == "teesim") { if (b ~ /^uid:/) b = ""; else sub(/@[0-9]+$/, "", b) }
            reqexact[tok] = 1
            if (b != "") reqbase[b] = 1
            next
        }
        {
            tok = $0; b = tok
            if (backend == "tricky") { if (b ~ /[?!]$/) b = substr(b, 1, length(b) - 1) }
            else if (backend == "teesim") { if (b ~ /^uid:/) b = ""; else sub(/@[0-9]+$/, "", b) }
            hit = (tok in reqexact) || (backend == "tricky" && b != "" && (b in reqbase))
            if (hit) { if (!(tok in seen)) { print tok > removedfile; seen[tok] = 1 } }
            else keep[++n] = tok
        }
        END { for (i = 1; i <= n; i++) print keep[i] }
    ' "$dir/req" "$dir/cur" > "$dir/combo" 2>/dev/null; then
        rm -rf "$dir" 2>/dev/null
        return 2
    fi
    removed=$(wc -l < "$dir/removed" 2>/dev/null | tr -d ' ')
    if [ "${removed:-0}" = "0" ]; then
        rm -rf "$dir" 2>/dev/null
        return 1
    fi
    KL_REMOVED_LIST=$(tr '\n' ',' < "$dir/removed" 2>/dev/null | sed 's/,$//')

    if [ ! -s "$dir/combo" ]; then
        rm -rf "$dir" 2>/dev/null
        return 3
    fi

    if [ "$KL_BACKEND" = "omk" ]; then
        if [ -f "$KL_PATCH" ]; then
            omk_write_list "$dir/combo"; rc=$?
            # 请求里明明有可移出的条目，writer 却说内容一致：按失败处理，
            # 不能让调用方以为删掉了。
            [ "$rc" = 1 ] && rc=2
        fi
    elif [ "$KL_BACKEND" = "teesim" ]; then
        if [ -f "$KL_PATCH" ]; then
            $AWK_CMD -v listfile="$dir/combo" -v statusfile="$dir/status" \
                -f "$KL_PATCH" "$TARGET_FILE" > "$dir/out" 2>/dev/null
            if [ "$(cat "$dir/status" 2>/dev/null)" = "ok" ] && [ -s "$dir/out" ]; then
                chmod 600 "$dir/out" 2>/dev/null
                chown root:root "$dir/out" 2>/dev/null
                mv -f "$dir/out" "$TARGET_FILE" 2>/dev/null && rc=0
            fi
        fi
    else
        # Tricky：只删匹配的条目行，注释、空行与其余条目原样保留。
        # 模式后缀属于同一个应用，按基础包名删；行内注释不参与比较。
        if $AWK_CMD '
            FILENAME == ARGV[1] {
                tok = $0; b = tok
                if (b ~ /[?!]$/) b = substr(b, 1, length(b) - 1)
                reqexact[tok] = 1
                if (b != "") reqbase[b] = 1
                next
            }
            {
                orig = $0
                line = $0; sub(/\r$/, "", line)
                h = index(line, "#"); body = h ? substr(line, 1, h - 1) : line
                gsub(/^[ \t]+|[ \t]+$/, "", body)
                tok = body; b = tok
                if (b ~ /[?!]$/) {
                    b = substr(b, 1, length(b) - 1)
                    sub(/[ 	]+$/, "", b)
                }
                if ((tok in reqexact) || (b != "" && (b in reqbase))) next
                print orig
            }
        ' "$dir/req" "$TARGET_FILE" > "$dir/out" 2>/dev/null; then
            chmod 644 "$dir/out" 2>/dev/null
            mv -f "$dir/out" "$TARGET_FILE" 2>/dev/null && rc=0
        fi
    fi

    # 移出前把当前名单并入 ever：手工加进文件、还没同步过的包也被记住，
    # 移出后才能在「已安装」里显示成「已排除」，而不是凭空消失。
    if [ "$rc" = 0 ]; then
        entries_to_bases "$dir/cur" > "$dir/curbase" 2>/dev/null
        ever_add_list "$dir/curbase"
    fi
    rm -rf "$dir" 2>/dev/null
    return "$rc"
}

# ---------- 修改 Tricky 条目的模式 ----------
# 说明：Tricky Store OSS 的 target.txt 支持 ?（强制叶证书破解）与 !（强制证书
#       生成），不带后缀为自动。只改这一行的后缀，注释与其余条目原样保留；
#       写完由 Tricky 自己的 FileObserver 重载（MOVED_TO）。
# 用法：set_tricky_mode <包名> <auto|leaf|generate>
# 返回：0=已修改 1=无需修改/没有这个包 2=失败
set_tricky_mode() {
    local pkg="$1" mode="$2" dir out status rc=2

    [ "${KL_BACKEND:-}" = "tricky" ] || return 2
    is_pkg_token "$pkg" || return 2
    case "$mode" in auto|leaf|generate) ;; *) return 2 ;; esac
    [ -f "$TARGET_FILE" ] || return 2
    [ -n "${AWK_CMD:-}" ] || AWK_CMD=$(find_awk)
    [ -n "$AWK_CMD" ] && [ -f "${KL_PATCH%/*}/tricky_mode.awk" ] || return 2

    dir="${KL_DIR}/.kl_mode.$$"
    mkdir -p "$dir" 2>/dev/null || return 2
    out="$dir/out"; status="$dir/status"
    $AWK_CMD -v pkg="$pkg" -v mode="$mode" -v statusfile="$status" \
        -f "${KL_PATCH%/*}/tricky_mode.awk" "$TARGET_FILE" > "$out" 2>/dev/null

    case "$(cat "$status" 2>/dev/null)" in
        ok)
            chmod 644 "$out" 2>/dev/null
            mv -f "$out" "$TARGET_FILE" 2>/dev/null && rc=0
            ;;
        same|none) rc=1 ;;
        *) rc=2 ;;
    esac
    rm -rf "$dir" 2>/dev/null
    return "$rc"
}

# ---------- 原子替换并保留目标文件属性 ----------
# 说明：界面改后端配置时用。new 必须与 target 在同一目录（rename 才是原子的）；
#       先按原文件的 owner / mode / SELinux 上下文修正 new，有备份就先 cp -p，
#       最后 mv。目标不存在时按 600 root 落地。
# 用法：write_atomic_preserve <目标> <新文件> <备份路径|"">
# 返回：0=成功 1=失败
write_atomic_preserve() {
    local target="$1" new="$2" backup="$3"
    local uid gid mode ctx

    [ -f "$new" ] || return 1

    if [ -f "$target" ]; then
        uid=$(stat -c %u "$target" 2>/dev/null)
        gid=$(stat -c %g "$target" 2>/dev/null)
        mode=$(stat -c %a "$target" 2>/dev/null)
        ctx=$(ls -Zd "$target" 2>/dev/null | ${AWK_CMD:-awk} '{print $1}')
        [ -n "$uid" ] && [ -n "$gid" ] && chown "$uid:$gid" "$new" 2>/dev/null
        [ -n "$mode" ] && chmod "$mode" "$new" 2>/dev/null
        if [ -n "$ctx" ] && command -v chcon >/dev/null 2>&1; then
            chcon "$ctx" "$new" 2>/dev/null
        fi
        if [ -n "$backup" ]; then
            cp -p "$target" "$backup" 2>/dev/null && chmod 600 "$backup" 2>/dev/null
        fi
    else
        chmod 600 "$new" 2>/dev/null
    fi

    mv -f "$new" "$target" 2>/dev/null
}

# ---------- 后端名称 ----------
# 说明：用于日志与模块描述展示
# 用法：backend_name_into —— 只把显示名放进 $KL_BACKEND_NAME（不输出）
#       backend_name       —— echo 那份，留给 $(backend_name) 的老调用方
# 为什么两份：status 与 backend-info 每条命令都要这个名字，而 $(backend_name) 是
#       一次子壳（真机约 40ms）。热路径走 _into，脚本里给人看的那行继续用 echo 那份。
KL_BACKEND_NAME=""
backend_name_into() {
    case "$KL_BACKEND" in
        teesim) KL_BACKEND_NAME='TEE Simulator' ;;
        omk)    KL_BACKEND_NAME='OhMyKeymint' ;;
        *)      KL_BACKEND_NAME='Tricky Store' ;;
    esac
}

backend_name() {
    backend_name_into
    # 用 printf 而不是 mksh 的 print：这份库也会被 tests/ 在主机 shell 里 source，
    # 那边没有 print 内置。热路径已经不走这里了（调用方直接用 $KL_BACKEND_NAME）。
    printf '%s\n' "$KL_BACKEND_NAME"
}

# ---------- OhMyKeymint 写入 ----------
# 说明：只替换 injector.toml 里的 scoop 数组；其余字节、owner/mode 与 SELinux
#       上下文原样保留；内容一致不落盘。成功改动后给 OMK 的 injector 守护进程
#       写一个重启请求（它自己的 restart.injector 机制），让新名单生效。
# 用法：omk_write_list <每行一个包名的文件>
# 返回：0=已写入 1=内容一致 2=失败
omk_write_list() {
    local list="$1" out status uid gid mode ctx rc=2 _cn

    [ -f "$TARGET_FILE" ] || return 2
    [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
    [ -n "$AWK_CMD" ] && [ -f "$KL_PATCH" ] || return 2

    out="$(dirname "$TARGET_FILE")/.injector.toml.keylens.$$"
    status="${out}.status"
    uid=$(stat -c %u "$TARGET_FILE" 2>/dev/null)
    gid=$(stat -c %g "$TARGET_FILE" 2>/dev/null)
    mode=$(stat -c %a "$TARGET_FILE" 2>/dev/null)
    ctx=$(ls -Zd "$TARGET_FILE" 2>/dev/null | ${AWK_CMD:-awk} '{print $1}')

    rm -f "$out" "$status" 2>/dev/null
    $AWK_CMD -v listfile="$list" -v statusfile="$status" -f "$KL_PATCH" "$TARGET_FILE" > "$out" 2>/dev/null
    if [ "$(cat "$status" 2>/dev/null)" = "ok" ] && [ -s "$out" ]; then
        if cmp -s "$out" "$TARGET_FILE" 2>/dev/null; then
            rc=1
        else
            [ -n "$uid" ] && [ -n "$gid" ] && chown "$uid:$gid" "$out" 2>/dev/null
            [ -n "$mode" ] && chmod "$mode" "$out" 2>/dev/null
            if [ -n "$ctx" ] && command -v chcon >/dev/null 2>&1; then
                chcon "$ctx" "$out" 2>/dev/null
            fi
            cp -p "$TARGET_FILE" "$KL_DIR/injector.toml.bak" 2>/dev/null
            mv -f "$out" "$TARGET_FILE" 2>/dev/null && rc=0
        fi
    fi
    rm -f "$out" "$status" 2>/dev/null
    [ "$rc" = 0 ] && omk_request_reload
    return "$rc"
}

# 说明：给 OMK 的 injector 守护进程写重启请求（它自己的机制，消费后删除）。
# 用法：omk_request_reload
omk_request_reload() {
    [ -d "$OMK_STATE_DIR" ] || return 0
    : > "$OMK_STATE_DIR/restart.injector" 2>/dev/null
}

# ---------- TEE Simulator 后端写入 ----------
# 说明：调用 backends/teesim.awk 定点替换 config.json 中 default profile 的 apps；
#       其它字段与其它 profile 原样保留；无法可靠定位数组时放弃写入，不改动原文件。
# 用法：sync_teesim_config <config.json> <临时文件>
# 返回：0=已写入 1=内容一致未写入 2=失败或结果为空
sync_teesim_config() {
    local config="$1" tmp="$2"
    local out="${tmp}.json" status="${tmp}.status"
    local rc=2

    KL_COUNT=0
    # awk 可能在上次探测之后才可用（例如后装了 busybox），此处按需重探
    [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)

    if [ -f "$config" ] && [ -n "$AWK_CMD" ] && [ -f "$KL_PATCH" ]; then
        if ! build_app_list "$tmp"; then
            log_warn "⚠️ 已装列表为空但基线非空：跳过本次写入，避免误清名单（手动同步可强制）"
            rm -f "$tmp" 2>/dev/null
            return 2
        fi
        [ -s "$tmp" ] && {
            # 生成替换后的内容；状态文件不是 "ok" 说明未定位到 apps 数组，保持原配置
            rm -f "$out" "$status" 2>/dev/null
            $AWK_CMD -v listfile="$tmp" -v statusfile="$status" -f "$KL_PATCH" "$config" > "$out" 2>/dev/null

            if [ "$(cat "$status" 2>/dev/null)" = "ok" ] && [ -s "$out" ]; then
                if cmp -s "$out" "$config" 2>/dev/null; then
                    rc=1                       # 内容一致，无需落盘
                else
                    chmod 600 "$out" 2>/dev/null
                    chown root:root "$out" 2>/dev/null
                    mv -f "$out" "$config" 2>/dev/null && rc=0
                fi
                # 内容与目标文件一致（刚写进去或本来就一样），这一趟的增量就算生效了：
                # 提交基线，下次按新基线算。写失败（rc=2）不推进，否则卸载事件会漏。
                if [ "$rc" != "2" ]; then
                    mv -f "$ST_INSTALLED_NEW" "$ST_INSTALLED" 2>/dev/null
                    chmod 600 "$ST_INSTALLED" 2>/dev/null
                    mv -f "$ST_EVER_NEW" "$ST_EVER" 2>/dev/null
                    chmod 600 "$ST_EVER" 2>/dev/null
                    drop_legacy_state
                fi
            fi
        }
    fi

    rm -f "$tmp" "$out" "$status" 2>/dev/null
    return "$rc"
}

# ---------- OhMyKeymint 后端写入 ----------
# 说明：与 TEE Simulator 同一套基线/ever 提交语义；文件替换由 omk_write_list 负责。
# 用法：sync_omk_injector <injector.toml> <临时文件>
# 返回：0=已写入 1=内容一致未写入 2=失败或结果为空
sync_omk_injector() {
    local config="$1" tmp="$2" rc cur_now new_now

    KL_COUNT=0
    [ -f "$config" ] || return 2
    [ -n "$AWK_CMD" ] || AWK_CMD=$(find_awk)
    [ -n "$AWK_CMD" ] && [ -f "$KL_PATCH" ] || return 2

    if ! build_app_list "$tmp"; then
        log_warn "⚠️ 已装列表为空但基线非空：跳过本次写入，避免误清名单（手动同步可强制）"
        rm -f "$tmp" 2>/dev/null
        return 2
    fi
    [ -s "$tmp" ] || { rm -f "$tmp" 2>/dev/null; return 2; }

    # 集合相同就不落盘：首次接入沿用现有 scoop 时集合本来就没变，
    # 不该为了统一排版去改用户的 injector.toml（也不该触发 OMK 重载）。
    # 集合比较的基线也必须带退码：读不到时当成"不一样"就会继续往下写，
    # 等于拿一份空基线去比、再把新内容落盘。
    _cn=$(current_target_apps 2>/dev/null) || { rm -f "$tmp" 2>/dev/null; return 2; }
    cur_now=$(printf '%s\n' "$_cn" | sed '/^[[:space:]]*$/d' | sort -u)
    new_now=$(sed '/^[[:space:]]*$/d' "$tmp" 2>/dev/null | sort -u)
    if [ "$cur_now" = "$new_now" ]; then
        rc=1
    else
        omk_write_list "$tmp"; rc=$?
    fi
    if [ "$rc" != "2" ]; then
        mv -f "$ST_INSTALLED_NEW" "$ST_INSTALLED" 2>/dev/null
        chmod 600 "$ST_INSTALLED" 2>/dev/null
        mv -f "$ST_EVER_NEW" "$ST_EVER" 2>/dev/null
        chmod 600 "$ST_EVER" 2>/dev/null
        drop_legacy_state
    fi
    rm -f "$tmp" 2>/dev/null
    [ "$rc" = 0 ] && log_info "🔁 已请求 OhMyKeymint 重载 injector"
    return "$rc"
}

# ---------- 模块描述 ----------
# 说明：把 description 字段替换为指定文本（写入前先落临时文件，成功才覆盖）。
# 用法：set_module_desc <module.prop> <描述文本>
# 返回：0=成功 1=失败
set_module_desc() {
    local prop_file="$1" desc="$2"
    local tmp_file mode_file

    [ -f "$prop_file" ] || return 1

    tmp_file="${prop_file}.tmp.$$"
    sed "s/^description=.*/description=$desc/" "$prop_file" > "$tmp_file" 2>/dev/null || {
        rm -f "$tmp_file" 2>/dev/null
        return 1
    }
    # 落盘必须是"改名"：旧写法 sed 到 tmp 之后又 `cat > 原文件` —— 那一步照样先截断
    # 再写，掉电/被杀就留下半截或空的 module.prop，管理器里显示成模块坏了。
    # 权限在改名**之后**补：改名会带上 tmp 的（umask 077 下是 600），而原 mode 是
    # 安装脚本定的；先 mv 保证"要么旧版要么新版"，再 chmod 补回原权限。
    mode_file=$(stat -c %a "$prop_file" 2>/dev/null)
    mv -f "$tmp_file" "$prop_file" 2>/dev/null || {
        rm -f "$tmp_file" 2>/dev/null
        return 1
    }
    [ -n "$mode_file" ] && chmod "$mode_file" "$prop_file" 2>/dev/null
    return 0
}

# 说明：把运行状态写回 description：后端 / 应用总数 / 更新时间
# 用法：update_module_desc <module.prop> <应用总数>
# 返回：0=成功 1=失败
update_module_desc() {
    set_module_desc "$1" "✅ [$(backend_name) | 应用: $2 | 更新: $(date '+%H:%M')]"
}

# 说明：写入失败时把失败状态写进 description，避免界面仍显示成正常状态
# 用法：mark_module_failed <module.prop>
# 返回：0=成功 1=失败
mark_module_failed() {
    set_module_desc "$1" "⚠️ [$(backend_name) | 写入失败 | 更新: $(date '+%H:%M')]"
}

# 说明：因后端冲突停止运行时，把停止提示写进 description，
#       这样无需看日志，在管理器界面即可直接看到模块已停止。
# 用法：mark_module_stopped <module.prop>
# 返回：0=成功 1=失败
mark_module_stopped() {
    set_module_desc "$1" "⛔ [模块已停止 | 多个密钥库后端同时启用]"
}

# ---------- 同步入口 ----------
# 说明：按当前后端写入目标文件，随后刷新模块描述；写入失败时描述标注失败状态。
# 用法：run_sync <module.prop> <临时文件>
# 返回：0=已写入 1=内容一致未写入 2=失败或结果为空
run_sync() {
    local prop_file="$1" tmp="$2"
    local rc=2 _bin _out _synced_rc _synced_count

    # 优先走命令层二进制：service.sh 的后台同步、action.sh 的手动入口、安装期的 customize.sh
    # 从此不再依赖 backends/*.awk（那十九份是这条链路上最后的 awk 用户）。
    # 只认输出里的 `rc=` 那一行：二进制跑不起来、后端冲突、锁被占都没有这一行，
    # 那种情况一律照旧回退到下面的 shell 实现，不把"环境问题"报成"同步失败"。
    # KL_LOCK_HELD 是把"锁已经在调用方手上"接力给子进程——不加它，子进程会自己抢自己的锁
    # （锁按持有者证据判活，父 shell 的 cmdline 里就带着模块名），白等六秒后报「守护进程正在写入」。
    # 成功/失败的模块描述由二进制自己写，所以这条分支不再碰 mark_module_failed / update_module_desc。
    # KL_USE_RUST=0 是"命令层整个回到 shell"的调试闸，这条分支也得跟着它，不然那个闸是漏的。
    _bin="${KL_BIN:-${MODDIR:-}/bin/keylens}"
    if [ "${KL_USE_RUST:-1}" = "1" ] && [ -x "$_bin" ]; then
        _out=$(KL_LOCK_HELD="${KL_LOCK_HELD:-0}" "$_bin" sync)
        _synced_rc=$(printf '%s\n' "$_out" | sed -n 's/^rc=\([0-9]*\)$/\1/p')
        if [ -n "$_synced_rc" ]; then
            _synced_count=$(printf '%s\n' "$_out" | sed -n 's/^count=\([0-9]*\)$/\1/p')
            KL_COUNT="${_synced_count:-0}"
            return "$_synced_rc"
        fi
    fi

    if [ "$KL_BACKEND" = "teesim" ]; then
        sync_teesim_config "$TARGET_FILE" "$tmp"
        rc=$?
    elif [ "$KL_BACKEND" = "omk" ]; then
        sync_omk_injector "$TARGET_FILE" "$tmp"
        rc=$?
    elif command -v sync_target_list >/dev/null 2>&1; then
        sync_target_list "$TARGET_FILE" "$tmp"
        rc=$?
    else
        KL_COUNT=0
    fi

    if [ "$rc" = "2" ]; then
        mark_module_failed "$prop_file"
    else
        update_module_desc "$prop_file" "$KL_COUNT"
    fi
    return "$rc"
}

# ---------- 备份名 → 后端文件 ----------
# 回滚是破坏性操作，所以只认这张表：名字是我们在写之前起的，路径由后端决定，
# 不接受调用方给任意路径。不属于当前后端时返回 1（界面据此不显示那一行）。
# 用法：backup_target_for <备份文件名>
backup_target_for() {
    local name="$1"

    case "$name" in
        config.json.bak)        [ "$KL_BACKEND" = teesim ] && printf '%s' "$TEESIM_CONFIG" ;;
        overrides.json.bak)     [ "$KL_BACKEND" = teesim ] && printf '%s' "$TEESIM_DIR/overrides.json" ;;
        injector.toml.bak)      [ "$KL_BACKEND" = omk ] && printf '%s' "$OMK_INJECTOR" ;;
        config.toml.bak)        [ "$KL_BACKEND" = omk ] && printf '%s' "$OMK_DIR/config.toml" ;;
        keybox.xml.bak)         backend_keybox_path && printf '%s' "$KEYBOX_PATH" ;;
        security_patch.txt.bak) [ "$KL_BACKEND" = tricky ] && printf '%s' "$TSTORE_DIR/security_patch.txt" ;;
        *) return 1 ;;
    esac
    return 0
}
