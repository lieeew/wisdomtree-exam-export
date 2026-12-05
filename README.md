# 学习通 / 智慧树 考试题目导出（油猴脚本）

在 `onlineexamh5new.zhihuishu.com` 的考试页，把**题目和选项**导出成 Markdown / CSV / JSON。
只读脚本：不会保存答案、不会交卷。

## 安装

1. 浏览器装 [Tampermonkey](https://www.tampermonkey.net/)。
2. 新建脚本，把 `xxt-exam-export.user.js` 全文粘贴进去，保存。

## 使用

1. 登录后打开考试页，例如
   `https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList/doexamination/473252/…`
2. 页面右下角出现「导出题目 / 填答案」面板，显示「已抓到 N 道题」。
3. 点 Markdown / CSV / JSON 即可下载。

题目数据来自页面自己发出的取卷接口，脚本在 `document-start` 挂钩 XHR/fetch 把响应留下来：

| 场景 | 接口 |
|---|---|
| 考试页 | `taurusexam-api.zhihuishu.com/taurusExam/gateway/t/v1/student/doExam` |
| 作业页 | `studentexam-api.zhihuishu.com/studentExam/gateway/t/v1/student/doHomework` |
| 已交卷/结果页 | `.../studentExam/gateway/t/v1/student/lookHomework` |

导出内容：序号、题型、分值、题干、选项 A/B/C…（选项含图片的会标「（含图片）」），
材料题的子题会拆成独立题目并带「材料：」前缀。

## 自动填答案

面板里有个输入框，粘进答案表后点「填答案」，脚本会去点页面上的对应选项
（点 `.nodeLab` → 组件的 `handleClickCheck` 勾选并立刻 `saveStudentAnswer` 存到服务端）。

答案表支持带小节标题的格式（字母后面的内容只是说明，会被忽略）：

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
1. B                 ← 只按题号
3. 中国的首都是哪里？ -> 北京   ← 按题干，答案可写字母也可写选项内容
```

- 匹配顺序：**小节 + 小节内序号** → 全局题号 → 题干 → 顺序。
  所以题号是全局的（单选 1-10、多选 11-20、判断 21-40）或分节的都能对上。
- 「题干模板」按钮会把当前页面的题号+题干复制出来，照着填答案再粘回来。
- 输入框内容存在 localStorage，刷新不丢。

注意：

- **多选题会先取消之前勾的，再重新选**：填之前把该题已勾但不在答案里的选项逐个取消，
  然后再点目标选项（状态栏会提示「第 N 题已取消旧选项 X」）。
- 单选/判断是 radio，没法单独取消，点目标选项时组件本身会先把同题其它选项清掉，等效于先取消再选。
- 每次点击都会校验选中状态；被页面组件的 3 秒节流吞掉时会自动等一下重试（最多 3 次）。
- 填完选项答案就已提交给服务端（不需要再点「下一题」），但**交卷仍需自己点**。
- 触发易盾验证码（-12）时该题会保存失败，页面会弹验证框，手动过一次即可。
- 选项是图片、导出里没有选项文字的题，答案表里直接写字母（如 `7. C`），否则匹配不上。
- 状态栏会列出没对上的题（没认出答案 / 缺某个选项 / 没点上），填完记得看一眼。



## 备注

- 脚本必须在**打开考试页之前**就装好（默认 `document-start` 运行），否则抓不到第一次的取卷响应；
  装好后刷新一下考试页即可。
- 脚本内含「大赦天下」：接管 `window.setTimeout/setInterval`，把来自
  `checkoutNotTrustScript`（平台每 60 秒跑一次的「检测到异常脚本」检测）的定时器丢掉，
  避免答题过程中被弹窗打断。
- 想看抓到的原始数据：控制台执行 `__xxtExamExportApi.examBase`。
- 自测：`node test_user_script.js`（无浏览器，stub 最小 DOM 跑一遍抓包→导出→答案解析→点选→大赦补丁）。

## 文件

- `xxt-exam-export.user.js` — 油猴脚本本体
- `test_user_script.js` — 无浏览器单测
