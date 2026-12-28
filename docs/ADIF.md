# ADIF 支持与字段保真

听波日志以 **ADIF 3.1.4** 作为交换格式，同时兼容常见的 ADIF 2.x 文件。实现位于 `packages/core/src/adif.ts`，客户端导入/导出、QSL 平台适配与管理后台共用同一套解析与导出代码。

## 解析器能力

`parseAdif(input: string | Uint8Array)` 支持：

- UTF-8 文本与文件字节；自动去除 UTF-8 BOM；
- 带标准文件头（`<ADIF_VER>`、`<PROGRAMID>`、`<PROGRAMVERSION>`、`<CREATED_TIMESTAMP>`、`<EOH>`）或**无文件头**的 ADIF；
- **带长度**的字段 `<TAG:length>`、带类型指示符 `<TAG:length:type>`，以及不带长度的简单字段 `<TAG>value`；
- 字段长度按 **Unicode 码点**计算（符合 ADIF 对字符串长度的定义），而不是 UTF-16 码元或字节；
- 一个文件中的多条记录、重复的 `<EOH>` / `<EOR>`、标签外的空白与文件开头的人类可读前言（常见于 eQSL 导出）；
- 缺少 `<EOR>` 的记录会在末尾补录并给出警告；
- 无 `<EOH>` 但存在字段与 `<EOR>` 的无头文件会被正确认定为 QSO 字段；
- 检测 HTML 错误页（例如平台认证失败下载到的网页），返回明确错误而不是产生空日志；
- 保留头字段及其类型、每个 QSO 记录中的未知字段和类型指示符，供**无损往返**导出。

解析结果：

```ts
interface AdifParseResult {
  header: Record<string, string>;
  headerTypes?: Record<string, string>;
  records: Array<{ fields: Record<string, string>; types?: Record<string, string> }>;
  warnings: string[];
  errors: string[];
  hasHeader: boolean;
}
```

- 缺失 `<CALL>` 或 `<QSO_DATE>` 无效的记录在导入时进入 `skipped`，不会中断其余记录；
- 缺少 `MODE` 时仍导入并警告（模式保存为 `OTHER`）；
- 缺少 `TIME_ON` 时补 `000000` 并保留在记录中；
- `BAND` 缺失时可根据 `FREQ` 推导；`DXCC`、`COUNTRY`、`CQZ`、`ITUZ`、`CONT`、`PFX` 缺失时尝试用呼号数据库补全。

## 结构化映射（标准字段）

导出与导入相互对应。主要字段：

| 类别 | ADIF 字段 | 内部字段 |
| --- | --- | --- |
| 对方 | `CALL` | `call` |
| 时间 | `QSO_DATE`、`TIME_ON`、`TIME_OFF` | `qsoDate`、`timeOn`、`timeOff` |
| 频率 | `BAND`、`FREQ` | `band`、`freq` |
| 模式 | `MODE`、`SUBMODE` | `mode`、`submode` |
| 信号 | `RST_SENT`、`RST_RCVD` | `rstSent`、`rstRcvd` |
| 卫星 | `SAT_NAME`、`SAT_MODE`、`PROP_MODE` | `satellite`、`satMode`、`propMode` |
| 位置 | `GRIDSQUARE`、`VUCC_GRIDS`、`MY_GRIDSQUARE` | `grid`、`vuccGrids`、`myGrid` |
| 实体/分区 | `DXCC`、`COUNTRY`、`CQZ`、`ITUZ`、`CONT`、`PFX` | `dxcc`、`country`、`cqZone`、`ituZone`、`continent`、`prefix` |
| 其他地理 | `STATE`、`IOTA` | `state`、`iota` |
| 人员/位置 | `NAME`、`QTH`、`QSL_VIA` | `name`、`qth`、`qslVia` |
| 备注 | `NOTES`、`COMMENT` | `notes`、`comment` |
| 设备 | `TX_PWR`、`STATION_CALLSIGN`、`OPERATOR` | `txPower`、`stationCallsign`、`operator` |
| QSL | `QSL_SENT`、`QSL_SENT_VIA`、`QSLSDATE`、`QSL_RCVD`、`QSL_RCVD_VIA`、`QSLRDATE` | `confirmations.paper`（按来源与 QSL_RCVD_VIA 也会归入 eQSL） |
| LoTW | `LOTW_QSL_SENT`、`LOTW_QSLSDATE`、`LOTW_QSL_RCVD`、`LOTW_QSLRDATE` | `confirmations.lotw` |
| eQSL | `EQSL_QSL_SENT`、`EQSL_QSLSDATE`、`EQSL_QSL_RCVD`、`EQSL_QSLRDATE` | `confirmations.eqsl` |

其他未列入上表的 QSO 字段会保存在 `extra` 中，并在导出时原样写回；若原文件带有类型指示符（如 `:N`、`:S`、`:E`、`:D`），类型会保存在 `extraTypes` 并在导出时一并保留。**已映射的标准字段不会因为 `extra` 中残留的同名旧值而被覆盖**。

## QSL 状态的解释

导入时根据以下规则将 ADIF QSL 字段映射为听波日志的确认状态（`confirmed` / `sent` / `requested`）：

- `Y`/`V` → 已确认；`R`/`Q` → 已请求；`Y` 用于发送状态时 → 已寄出/已上传；`N` → 未确认（不建立额外状态）。
- 文件来源用于区分冲突语义：
  - `PROGRAMID` 含 `LOTW`：`QSL_RCVD=Y` 归入 LoTW 确认；`APP_LoTW_RXQSO` 表示已接受上传但尚未确认，记 LoTW 已发送；
  - `PROGRAMID` 含 `EQSL`：`QSL_RCVD=Y` / `EQSL_QSL_RCVD=Y` 归入 eQSL；
  - `PROGRAMID` 含 `QRZ`：`QSL_RCVD=Y` 归入 QRZ（记录在客户端确认渠道中）；
  - 其他来源：依据 `QSL_RCVD_VIA=E` 归入 eQSL，否则视为纸质卡片。
- 显式的 `LOTW_QSL_*` 与 `EQSL_QSL_*` 字段始终优先，不论文件来源。
- **QRZ Logbook 与 Club Log** 没有通用的标准 ADIF 确认字段。听波日志使用应用自定义字段在导出的 ADIF 中保留这两类状态：
  - `APP_TB_QRZ_QSL`（`confirmed`/`sent`/`requested`/`none`）
  - `APP_TB_QRZ_DATE`
  - `APP_TB_CL_QSL`
  - `APP_TB_CL_DATE`
- 听波日志导出的 `QSL_SENT`/`QSL_RCVD` 与 `LOTW_QSL_*`/`EQSL_QSL_*` 字段由确认状态生成，并通过 `QSL_RCVD_VIA` 等标准字段表达渠道语义。若需要与其它软件往返，建议先导出小批量试读。

## 导出

`exportAdif(qsos, options)` / `exportAdifRecord(qso, options)`：

- 默认包含文件头：

  ```text
  <ADIF_VER:5>3.1.4
  <PROGRAMID:9>TINGBOLOG
  <PROGRAMVERSION:5>1.1.0
  <CREATED_TIMESTAMP:15>20261226 113000
  <EOH>
  <CALL:4>W1AW ... <EOR>
  ```

- 使用当前 `APP_VERSION` 与 `PROGRAMID='TINGBOLOG'`；`CREATED_TIMESTAMP` 为 UTC `YYYYMMDD HHmmss`；
- 所有已知字段按标准格式写出，未序列化的空字段不写出；
- 导出保留每条 QSO 的未知字段与类型指示符；
- 默认用 CRLF 换行，UTF-8 编码；
- 单个 QSO 导出可设置 `includeHeader:false`，供 QRZ/eQSL/Cloudlog 等要求“一条记录”的接口使用。

## 平台上报数据

- **LoTW 下载报告**：由服务端 `parseAdif` 读取，并用 `PROGRAMID` 来源提示 + QSL 字段写入确认；LoTW 报告中的 `APP_LoTW_*` 未知字段会保留。
- **eQSL InBox**：同上，来源为 eQSL；
- **QSL 上传**：向 eQSL/Club Log 上传带头的 ADIF；QRZ/Cloudlog 逐条上传带 `<CALL ...><EOR>` 的记录。

## 已知边界

1. 带长度的字段按码点切分；不带长度的字段遇到下一个 `<` 截止，因此字段值中不能包含未转义的 `<`（ADIF 本身也是这样定义的）。
2. 解析器不会强制要求 `ADIF_VER=3.1.4`，也不会拒绝较新的字段；未知字段保留但不解释其语义。
3. 对无效记录会跳过并在结果中给出原因，不会悄悄丢弃；交互式导入前可以查看预览并由用户确认是否导入。
4. 导出的二维码、`ADIF_VERS` 等头字段以外的高级属性不包含在听波日志的管理界面中；它们仍可作为未知字段往返。
5. 平台生成的 QSL 状态（尤其是 LoTW 的接受/确认时间）可能与实际略有延迟；最终以平台回拉结果为准。
6. 某些第三方软件自定义的 `APP_` 字段只作为未知字段保留，不会转换成听波日志的确认渠道（除上表的 `APP_TB_*` 外）。

## 参考与测试

- ADIF 3.1.4 规范：<https://www.adif.org/314/ADIF_314.htm>（外部链接，由 ADIF 组织维护）。
- 测试：`packages/core/tests/adif.test.ts` 覆盖带/不带文件头、长度与类型、Unicode、未知字段往返、QSL 来源区分、缺失字段、HTML 错误页、无 EOR、重复 EOH 等场景。
