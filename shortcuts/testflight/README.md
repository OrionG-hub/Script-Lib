# TestFlight 账号助手

纯 iOS 快捷指令：从账号列表选择一项，复制账号，并打开 TestFlight。支持备注、邮箱账号及手机号账号。无需 BoxJS、Surge、越狱或电脑参与日常使用。

这是手动登录的辅助工具。不会保存或恢复登录会话，也不会自动退出、输入密码、通过验证码或切换商店地区。

## 导入与使用

1. 将签名文件 `TestFlight-Accounts.shortcut` 保存到 iPhone 的“文件”App，打开并添加到快捷指令。
2. 在导入提示中填写账号，每行一个。若跳过配置，之后打开快捷指令编辑器，在顶部的“文本”动作中填写。

   ```text
   美国 | your-us-account@icloud.com
   香港 | your-hk-account@icloud.com
   备用 | +8613800000000
   ```

   也可以只填写账号，不写备注。分隔符支持 `|` 和 `｜`。请把示例替换为自己的账号，只填账号，不填密码。

3. 点击运行，选择账号。剪贴板中只保留账号，随后打开 TestFlight。
4. 在设备提供的原生登录界面手动切换账号、粘贴账号并完成验证；密码从系统“密码”App 取用。TestFlight 在当前版本是否提供独立退出入口，需要在你的 iPhone 上确认。若只能切换“媒体与购买项目”，会连带改变 App Store 登录账号，本快捷指令没有自动执行该操作。

增删账号或修改备注：编辑顶部“文本”动作。可将快捷指令添加到主屏幕以便启动。账号列表保存在快捷指令中；如果启用了快捷指令 iCloud 同步，列表也会随之同步。复制动作设置为仅本机剪贴板。

如果已通过同一 Apple 账号的 Mac 添加了 `TestFlight-Accounts`，可以先等待快捷指令 iCloud 同步，再在 iPhone 编辑账号列表。无需重复导入。

## 验证范围

- 3 项单元测试、4 项模拟集成测试通过：账号行解析、去除备注与空白、手机号、配置注入和动作变量连接。
- Python 生成器执行行覆盖率 98.21%（55/56 行），未覆盖命令行入口行；命令行生成另行执行通过。覆盖率不代表 iOS 动作运行覆盖率。
- `plutil` 校验及系统 `shortcuts sign --mode anyone` 签名通过。
- macOS 原生快捷指令导入界面已确认所有动作、文本变量连接和首次账号配置提示可解析，已导入空账号列表版本。
- 尚未在 iOS 27.3 beta2 上执行选择、剪贴板、TestFlight 启动及登录完整流程。模拟测试无法证明这些设备行为。

## 重新生成

使用 Python 3.9+；签名需要 macOS 的快捷指令命令。

```sh
python3 shortcuts/testflight/build.py
shortcuts sign --mode anyone \
  --input shortcuts/testflight/TestFlight-Accounts.unsigned.shortcut \
  --output shortcuts/testflight/TestFlight-Accounts.shortcut
python3 -m unittest discover -s shortcuts/testflight/tests -v
python3 -m trace --count --summary --coverdir /tmp/testflight-shortcut-coverage \
  --module unittest discover -s shortcuts/testflight/tests
```

导入签名文件 `TestFlight-Accounts.shortcut`；带 `unsigned` 的文件仅用于生成和结构检查。
