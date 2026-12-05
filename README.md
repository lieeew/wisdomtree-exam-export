# wisdomtree-exam-export

> 智慧树 / 知到（WisdomTree / Zhidao）在线考试（`onlineexamh5new.zhihuishu.com`）的 **Tampermonkey 脚本**：
> 在考试页把**题目和选项**导出成 Markdown / CSV / JSON，并可按你给的**答案表自动勾选**。
>
> 只做两件事：读页面已有的数据、点页面上的选项。**不会替你交卷**，也不伪造任何学习记录。

脚本名：`wisdomtree-exam-export`（WisdomTree = 智慧树；Tampermonkey 里的显示名也是这个）。

---

## 功能

| 功能 | 说明 |
|---|---|
| 导出题目 | 序号、题型、分值、题干、选项 A/B/C…（Markdown / CSV / JSON） |
| 自动填答案 | 粘一份答案表 → 自动点选对应选项，答案直接存到服务端 |
| 大赦天下 | 屏蔽平台每 60 秒一次的「检测到异常脚本」检测，避免答题被弹窗打断 |

## 安装

1. 浏览器安装 [Tampermonkey](https://www.tampermonkey.net/)（Chrome / Edge / Firefox 均可）。
2. 新建脚本，把 `wisdomtree-exam-export.user.js` 全文粘贴进去，保存。
3. **先装脚本再打开考试页**（脚本默认 `document-start` 运行，要抓页面第一次取卷的响应）；
   已经打开过页面的，刷新一下即可。

## 使用

### 导出题目

打开考试页，右下角出现「导出题目 / 填答案」面板：

```
https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList/doexamination/473252/…
```

面板显示「已抓到 N 道题」，点 `Markdown` / `CSV` / `JSON` 即可下载。

导出内容：

- 序号、题型、分值、题干、选项 A/B/C…（选项是图片的标「（含图片）」）
- 材料题的子题拆成独立题目，并带上「材料：」前缀
- JSON 里额外保留原始 HTML（`stem_html`、`options[].has_image`），方便二次处理

### 自动填答案

面板输入框里粘答案表 → 点「填答案」。

答案表支持带小节标题的格式（**字母后面的内容只是说明，会被忽略**）：

```
单选
1. B   早:中:晚 = 3:4:3
2. D   文火
多选
3. ACD  减少外出就餐；多蒸煮少油炸；少吃奶油蛋糕
判断（字母按你这份卷子的选项顺序）
4. B   错
```

也支持这两种写法：

```
1. B                      ← 只按题号
3. 中国的首都是哪里？ -> 北京   ← 按题干，答案可写字母，也可写选项内容
```

匹配顺序：**小节 + 小节内序号** → 全局题号 → 题干 → 顺序。
所以题号是全局的（单选 1-10、多选 11-20、判断 21-40）还是分节的，都能对上。

其它：

- 「题干模板」按钮把当前页面的题号 + 题干复制出来，照着填答案再粘回来。
- 输入框内容存在 localStorage，刷新不丢。
- 状态栏会汇报结果：点了多少项、取消了哪些旧选项、哪些题没认出答案 / 没点上。

## 它是怎么工作的

**取卷**：脚本不自己发请求（那样要处理登录态和 `secretStr` 的 AES 加密），而是
在 `document-start` 挂钩 `XMLHttpRequest` / `fetch`，把页面自己发出的取卷响应留下来：

| 场景 | 接口 |
|---|---|
| 考试页 | `taurusexam-api.zhihuishu.com/taurusExam/gateway/t/v1/student/doExam` |
| 作业页 | `studentexam-api.zhihuishu.com/studentExam/gateway/t/v1/student/doHomework` |
| 已交卷 / 结果页 | `.../studentExam/gateway/t/v1/student/lookHomework` |

响应结构 `rt.examBase.workExamParts[].questionDtos[]`，每题带 `name`（题干 HTML）、
`questionType.id`、`questionScore`、`questionOptions[{id, content}]`，子题在 `questionChildrens`。

**填答案**：点页面上的 `.nodeLab`（选项块）→ 组件的 `handleClickCheck` 会勾选并立刻
`saveStudentAnswer` 存到服务端。定位靠 DOM：

```
.examPaper_subject                 题目块
  .subject_num span                题号
  .subject_describe                题干
  .subject_type                    题型（【单选题】）
  .subject_node > .nodeLab         一个选项
    span.mr10 / .ABCase            "A."
    .node_detail                   选项内容（选中后加 .onChecked）
    input[value=选项id]            隐藏的 radio / checkbox
```

**大赦天下**：平台在 `created` 里就跑 `checkoutNotTrustScript()`，1 秒后查一次、之后每 60 秒查一次，
检测到「异常脚本」就弹窗并 `window.close()`。脚本在 `document-start` 抢先接管
`window.setTimeout / setInterval`，把来自 `checkoutNotTrustScript` 的定时器直接丢掉，
页面 bundle 之后拿到的就是接管版，检测不再触发。

## 注意事项

- **多选题会先取消之前勾的，再重新选**：把该题已勾、但不在答案里的选项逐个取消，
  然后再点目标选项（状态栏会提示「第 N 题已取消旧选项 X」）。
- 单选 / 判断是 radio，没法单独取消；点目标选项时组件本身会先清掉同题其它选项，等效于先取消再选。
- 每次点击都会校验选中状态；被组件 3 秒节流吞掉会自动等一下重试（最多 3 次）。
- 点完选项答案就提交给服务端了，**不需要再点「下一题」**，但**交卷仍需自己点**。
- 触发易盾验证码（接口返回 `-12`）时该题保存失败，页面会弹验证框，手动过一次即可。
- 选项是图片、导出里没有选项文字的题，答案表里直接写字母（如 `7. C`），否则匹配不上。
- 脚本必须在打开考试页**之前**装好，否则抓不到第一次取卷响应。

## 文件

```
wisdomtree-exam-export.user.js   油猴脚本本体
test_user_script.js       无浏览器单测（stub 最小 DOM）
README.md                 本文件
LICENSE                   MIT 许可（Greasy Fork 上显示用）
```

## 开发 / 自测

```bash
node test_user_script.js
```

单测用一个 mini DOM 跑完整链路：抓包 → 解析 → 导出 Markdown/CSV/JSON →
解析答案表（小节 / 题号 / 题干）→ 按题匹配 → 先取消旧选择再点新的 →
大赦补丁（检测用的定时器被丢弃、普通定时器不受影响）。

调试用接口挂在控制台：

```js
__wisdomtreeExamExportApi.examBase      // 抓到的原始试卷
__wisdomtreeExamExportApi.currentQuestions()
__wisdomtreeExamExportApi.parseAnswerTable('单选\n1. B')
```

## 发布到 Greasy Fork

### 一次性准备

1. 仓库先放到 GitHub（`@namespace` 得是个你自己打得开的地址）：

   ```bash
   git remote add origin https://github.com/lieeew/wisdomtree-exam-export.git
   git push -u origin master
   ```

   用户名不是 `lieeew` 的话，把脚本头部和上面命令里的 `lieeew` 一起换掉。

2. 元数据字段（`wisdomtree-exam-export.user.js` 顶部）：

   | 字段 | 说明 |
   |---|---|
   | `@name` | 一旦发布就不要再改，改名会被当成另一个脚本 |
   | `@namespace` | 脚本的身份标识，**发布后不能再改**，改了老用户就收不到更新 |
   | `@version` | 每次发版必须比线上大：`1.3.0 → 1.3.1 → 1.4.0` |
   | `@description` | 会预填成 Greasy Fork 站点上的脚本介绍 |
   | `@license` | `MIT` |
   | `@homepageURL` / `@supportURL` | GitHub 仓库和 issues 页面 |
   | `@downloadURL` / `@updateURL` | **不要写**。Greasy Fork 用自己的地址托管，装完就能自动更新 |

### 上传

1. 注册并登录 <https://greasyfork.org/zh-CN>。
2. 打开「脚本列表 → 添加新脚本」：<https://greasyfork.org/zh-CN/scripts/new>。
3. 填表单（这页的「名称 / 描述」和脚本头部的 `@name` / `@description` 要一致，不然两边对不上）：

   | 表单字段 | 填什么 |
   |---|---|
   | 脚本类型 | **公开用户脚本**（发布后任何人都能装；「未上架」别人搜不到，「库」是给 `@require` 用的） |
   | 名称 | `wisdomtree-exam-export` |
   | 描述 | 学习通/智慧树（WisdomTree / Zhidao）在线考试题目导出：把题目和选项导出为 Markdown / CSV / JSON，并可按答案表自动勾选。只读，不交卷。 |
   | 代码 | 把 `wisdomtree-exam-export.user.js` 全文粘进去 |
   | 或本地上传 | 更省事：点 **Choose File** 直接选 `wisdomtree-exam-export.user.js`，代码框会自己填上 |

4. 提交后跳到脚本页面，去「编辑」把 **主页**、**支持** 补成 GitHub 仓库地址，确认 **许可** 是 MIT，保存。
5. 脚本页会显示版本号 `1.3.0` 和你写的描述，装一次试试：Greasy Fork 点「安装」会给出一条
   `https://update.greasyfork.org/scripts/xxxxx/wisdomtree-exam-export.user.js` 的链接，
   浏览器打开它能下载到脚本就说明托管好了。

### 更新已发布的脚本

1. 改代码 → 把 `@version` 调大（**必须大于线上版本**，否则会被拒）。
2. 打开脚本页 →「编辑」→ 把新代码整段粘回代码框 → 保存。
3. 站点提示「新的版本」，版本历史里会多一条记录，老用户下次检查更新就能拿到。
4. 别用「添加新脚本」发新版，那样会变成两个脚本。

### 发版前自检

```bash
node test_user_script.js                       # 链路还正常
head -15 wisdomtree-exam-export.user.js        # name/namespace 没动、version 变大了
```

Greasy Fork 会检查代码语法、有没有压缩混淆、描述是不是默认文案。本项目源码是正常缩进的，
问题不大。要命的是两点：**代码必须是完整的一份**（不要贴省略号），**`@version` 一定要加**。

### 可能会被拒 / 下架

- 「大赦天下」那段是绕开目标站的异常脚本检测，属于跟平台规则对抗。Greasy Fork 审核或用户投诉
  都可能让它下架；真被下架就把 `amnesty()` 那段删掉，重新发一版纯导出功能。
- 目标平台的条款一般也禁止自动化答题。公开发布脚本等于公开可用，账号风险自己担。
