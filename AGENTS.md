# 仓库约定

## 人工审核

- 需要人工审核时，直接拼接对应的完整链接（可以直接点开），而非使用简短描述。不要只说「去审查页看某字」，把字、笔号、队列都拼进 URL。
  - 审查页：`http://<主机>:<端口>/#/review?char=<字>`；一批字用 `#/review?charList=<连写>&page=1`；按状态筛 `#/review?status=needs_review&page=1`。
  - 中线画板：`#/median-lab?char=<字>&stroke=<笔号>`；走势页：`#/stroke-trends?name=<笔名>`。
  - 端口按工作区：主工作区 4410，dev 工作区 4411；主机名按对方平时用的写（localhost 或局域网 IP）。
