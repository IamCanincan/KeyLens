# TEE 密钥转发

拦截点：`KlDevice::generateKey`。仅当 目标uid + `ATTESTATION_CHALLENGE` + 开关文件
`/data/misc/keystore/.kl-tee-forward` 存在 时，用 libbinder_ndk 取
`IKeyMintDevice/default`（checkService→waitForService；解析失败即回退软件路径），原参数转发；
成功则 `Keybox::ReplaceChain` 换成 keybox 链后返回 TEE keyblob。

失败回退：无开关、服务不可用、抛异常、返回不合规、keybox 缺失/过期、换链失败，
一律继续原软件 TA 路径，只打 LOGW，返回值语义不变。

权限：调用在 keystore2 进程内，binder 调用方恒为 uid 1017（keystore），无需新增
VINTF 声明（VINTF 只声明服务实例，不授权调用方）；真机未实测（无设备）。

验证：真机建开关文件后，用 keyattestation 应用生成密钥，链应为 keybox 根、
KeyDescription 来自 TEE；logcat 过滤 `tee-forward`。
