# Polar II Chamber ADS 整合測試

此專案以 ScienTech-Polar2 `main` 的 `7896e8cebfb4e19fb946b0492bdcb1fcee3a995b` 為基準。舊版 `Polar2Chamber` 專案仍可由 Editor 選取。

在 repo 根目錄執行下列指令，或在 Editor 選擇 `Polar2ChamberMain` 後按 Run。

```powershell
dotnet run --project src/AdsPlcSimulator.Host -- --Simulator:ProjectPath=../../projects/Polar2ChamberMain
```

預設使用本機 AMS router 的 port `25860`。用戶端可從 `GVL_Module.Chamber_Control` 探索 ModuleId `1`，其型別為 `PolarIIChamber`，位於 slot 1。陣列共六個 slot。slot 2–6 保留 PLC 的未啟用狀態。

## ADS 契約

`plc/Chamber` 收錄該 commit 的 `Modules/10_Chamber/DUTs/ExternalInterface` DUT 與 Parameter List。Framework 型別及 `Param_Config` 取自 RobustSolution_BATW 1.0.0.40，ECID 陣列容量為 600 筆。用戶端應重新掃描 ADS symbol/type mapping。

`ChamberServices.txt` 在 slot 1 註冊 159 個公開 Service，包含 commit 中的 135 個公開註冊，以及 PLC 工作樹 `ExternalInterface/README.md`「模擬回應 Service」表中的 24 個項目（2026-11-25 尚未提交）。公開註冊的 CompletionBehavior 取自各 FB 的 update 呼叫，模擬回應項目則依表格。未註冊欄位保留 `ServiceId = 0` 和 `CompletionBehavior = Unknown`。支援略過 ServiceId 0 的 SDK 可直接用掃描所得的定義 bind。

| 相對於 `ServiceCtrl`、`ServiceParam`、`ServiceStatus` 的路徑 | Service ID 或調整 |
|---|---|
| `Module.SetMode`、`Module.Initial`、`Module.SetConfig` | 1、2、5 |
| `Module.SingleProcess`、`Module.EMGS`、`Module.FlowCalibration`、`Module.CupChamberClean` | 3、4、8、9 |
| `Arm[1..4].ArmTest` | 1031、1131、1231、1331，執行至外部停止 |
| `Arm[1..4].ArmAlignTest` | 1032、1132、1232、1332，依 `TestTime` 完成 |
| `Arm[1..4].Lift.OPR` | 1033、1133、1233、1333 |
| `Cup[1..4].Lift.OPR` | 2009、2109、2209、2309 |
| `Holder.Vacuum.On`、`Holder.Vacuum.Off` | 3001、3002 |
| `Holder.Rotate.MoveVelocityCW`、`MoveVelocityCCW` | 3006、3007，維持 Execute 至 Stop／Abort |
| `Arm[1..3].NozzlePreflush` | 1030、1130、1230，Arm4 保留欄位且 ServiceId 為 0 |
| `Exhaust.Fan[1..4].SupplyFlowPID`、`FanAll.SupplyFlowPID` | 單顆或整組，FanAll 為 3441，operation parameter 為 `ControlMode` |
| `SideVent[1..4].Open／Close`、`SideVentAll.Open／Close` | 單支或整組，整組為 3541／3542 |
| `Cup[1..4].Lift.JogPositive／JogNegative／IncrementalJog／DecoupleStop` | 第 1 組為 2001–2004，其餘組每組加 100 |
| `Holder.Gripper.Open／Close`、`OutsideRing.Rotate.MoveVelocityCW／CCW` | 3003／3004、3203／3204 |

`config/module-config.json` 使用模擬器的 schema v5，依 PLC 註冊順序收錄 570 筆 ECID metadata。50 筆 SVID 的順序、ID、名稱、單位和型別來自 `H_UpdateVariable`。第一筆是 `ModuleMode`，啟動值為 `0`（Disable）。PLC 明確發布空字串的回授在模擬器也從空字串開始。

### ADS Layout

下列 offset 以 `Chamber_Control` 為基準。Offset 與大小的單位皆為 byte，與 PLC `.tmc` 的相對 layout 相同。

| Symbol | Offset | Size |
|---|---:|---:|
| `Chamber_Control` | 0 | 17,455,584 |
| `Chamber_Control[1]` | 0 | 2,909,264 |
| `Chamber_Control[1].ServiceCtrl` | 185,904 | 3,980 |
| `Chamber_Control[1].ServiceParam` | 189,888 | 107,696 |
| `Chamber_Control[1].ServiceStatus` | 297,584 | 2,611,676 |
| `Chamber_Control[1].ModuleConfigParamList` | 65,904 | 120,000 |

## 模擬行為

- Service Host 處理 PackML 命令、RequestId／ResponseId、SetConfig、alarm 和 alive watchdog。一般 NaturalCompletion Service 的模擬完成時間是 100 ms。
- `Module.SetMode` 接受 Manual／Disable，並更新 SVID 1。`Module.Initial` 在 Manual 時接受，鎖存模式參數，模擬等待 5 秒後完成並更新 SVID 1。其餘服務使用現有 Service Host 模擬。
- `Module.SingleProcess` 在 Starting 驗證並鎖存 step 計畫。筆數錯誤為 111，step 不合法為 112，Cycle 配對錯誤為 113。每個 step 依自身 `ProcessTime` 執行，Trace 依實際執行順序發布，最多保留 30 筆。Held 期間目前 step 持續計時，Unhold 後才推進。Held 接受 Stop，進入 Stopped 並結束進行中的 Trace，Reset 後回到 Idle。
- `Module.EMGS` 在 Manual 時 Abort 並發布模式拒絕 alarm。`Arm[n].ArmAlignTest` 與 `Module.FlowCalibration` 依 `TestTime` 模擬執行時間。Arm `NozzlePortPosition` 完成前會把對應 ECID 的角度發布至 Rotate Position SVID。
- ECID 值在每次 Run 從模擬器的型別預設值開始。設備回授、Composite child ownership／互鎖、實機 motion、控制迴路與 PLC PERSISTENT 資料屬於 PLC Runtime 測試範圍。

可在 TwinCAT 本機 AMS router 運作時重跑 ADS regression test。

```powershell
dotnet test --filter FullyQualifiedName~Polar2MainAdsTests
```
