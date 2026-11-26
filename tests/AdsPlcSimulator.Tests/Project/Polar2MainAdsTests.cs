using AdsPlcSimulator.Core.PackML;
using AdsPlcSimulator.Core.Plc;
using AdsPlcSimulator.Host.Ads;
using AdsPlcSimulator.Host.Project;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using TwinCAT.Ads;
using static AdsPlcSimulator.Tests.TestWait;

namespace AdsPlcSimulator.Tests.Project;

[Collection("AdsPort25855")]
[Trait("Category", "Ads")]
public sealed class Polar2MainAdsTests
{
    private const ushort Port = 25860;
    private const string Module = "GVL_Module.Chamber_Control[1]";

    [Fact]
    public async Task ServiceStatus_publishes_exactly_the_159_service_ids_from_ChamberServices()
    {
        using var root = new ProjectTestRoot();
        await using ProjectHost host = CreateHost(root);
        RunResult result = await host.RunAsync("Polar2ChamberMain");
        Assert.True(result.Outcome == RunOutcome.Started, result.Error);

        SimulatorSession session = host.Current!;
        SymbolTable symbols = session.Program.Symbols;
        string file = Path.Combine(session.ProjectDirectory, "plc", "ServiceIdentity", "ChamberServices.txt");
        ServiceIdentityTable identities = ServiceIdentityTable.Parse(File.ReadAllText(file),
            name => symbols.TryGetEnumValue(name, out long value) ? value : null);
        Assert.Equal(159, identities.Count);

        using var client = new AdsClient();
        client.Connect(AmsNetId.Local, Port);
        const string status = Module + ".ServiceStatus";
        await WaitUntilAsync(() => (PackMLState)(short)client.ReadValue(
            status + ".Module.SetMode.PackMLOut.eStateCurrent", typeof(short)) == PackMLState.Idle, "service initialization");

        int published = 0;
        foreach (string path in ServicePaths(status))
        {
            string relative = path[(status.Length + 1)..];
            uint expected = identities.Find(relative)?.ServiceId ?? 0;
            uint actual = (uint)client.ReadValue(path + ".ServiceId", typeof(uint));
            Assert.True(expected == actual, $"{path}.ServiceId expected {expected}, read {actual}.");
            if (actual != 0)
                published++;
        }
        // A listed path missing from the DUT also reduces the number of matching nonzero IDs.
        Assert.Equal(159, published);

        IEnumerable<string> ServicePaths(string parent)
        {
            Assert.True(symbols.TryGetChildren(parent, null, null, out var children, out string? error), error);
            foreach (SymbolChild child in children)
            {
                if (child.Type == "ST_ServiceStatus")
                    yield return child.Path;
                else if (!child.IsScalar)
                    foreach (string path in ServicePaths(child.Path))
                        yield return path;
            }
        }
    }

    [Fact]
    public async Task SingleProcess_validates_the_start_and_publishes_ordered_step_records_through_hold_and_stop()
    {
        using var root = new ProjectTestRoot();
        await using ProjectHost host = CreateHost(root);
        RunResult result = await host.RunAsync("Polar2ChamberMain");
        Assert.True(result.Outcome == RunOutcome.Started, result.Error);

        using var client = new AdsClient();
        client.Connect(AmsNetId.Local, Port);
        const string ctrl = Module + ".ServiceCtrl.Module.SingleProcess";
        const string param = Module + ".ServiceParam.Module.SingleProcess";
        const string status = Module + ".ServiceStatus.Module.SingleProcess";
        const string trace = status + ".TimeCollection";
        uint nextRequest = 0;

        await WaitState(PackMLState.Idle);
        await RejectStart(111, 0);
        client.WriteValue(param + ".ProcessStepCount", (ushort)51);
        await RejectStart(111, 51);
        client.WriteValue(param + ".ProcessStepCount", (ushort)1);
        await RejectStart(112, 1);
        WriteStep(1, 1000, cycle: 2, count: 0);
        await RejectStart(113, 1);

        client.WriteValue(param + ".ProcessStepCount", (ushort)2);
        WriteStep(1, 1000, cycle: 1, count: 2);
        WriteStep(2, 20, cycle: 2, count: 0);
        await Command(PackMLCommand.Start, PackMLState.Execute);
        await WaitUntilAsync(() => RecordCount() == 1, "the first trace slot");
        Assert.Equal("Step 1 c1/2", NameOf(1));
        Assert.Equal(string.Empty, EndOf(1));

        // The accepted step plan survives writes to the public input while the service is running.
        client.WriteValue(param + ".ProcessSteps[1].ProcessTime", 20u);
        await Command(PackMLCommand.Hold, PackMLState.Held);
        await Task.Delay(1100);
        Assert.Equal((ushort)1, RecordCount());
        Assert.Equal(string.Empty, EndOf(1));
        await Command(PackMLCommand.Unhold, PackMLState.Execute);
        await WaitUntilAsync(() => RecordCount() >= 3, "the second cycle to start without restarting the held timer", timeoutMs: 700);
        Assert.Equal("Step 2 c1/2", NameOf(2));
        Assert.Equal("Step 1 c2/2", NameOf(3));
        Assert.NotEmpty(EndOf(1));
        Assert.Equal(1u, ReasonOf(1));
        Assert.Equal(string.Empty, EndOf(3));

        await Command(PackMLCommand.Hold, PackMLState.Held);
        await Command(PackMLCommand.Stop, PackMLState.Stopped);
        Assert.Equal((ushort)3, RecordCount());
        Assert.NotEmpty(EndOf(3));
        Assert.Equal(3u, ReasonOf(3));
        await Command(PackMLCommand.Reset, PackMLState.Idle);

        WriteStep(1, 0, cycle: 1, count: 16);
        WriteStep(2, 0, cycle: 2, count: 0);
        await Command(PackMLCommand.Start, PackMLState.Execute);
        await WaitState(PackMLState.Complete);
        Assert.Equal((ushort)30, RecordCount());
        Assert.True(Read<bool>(trace + ".Overflow"));
        Assert.Equal("Step 2 c15/16", NameOf(30));
        Assert.Equal(1u, ReasonOf(30));

        T Read<T>(string path) => (T)client.ReadValue(path, typeof(T));
        ushort RecordCount() => Read<ushort>(trace + ".RecordCount");
        string NameOf(int slot) => Read<string>($"{trace}.Records[{slot}].Name");
        string EndOf(int slot) => Read<string>($"{trace}.Records[{slot}].EndTimestamp");
        uint ReasonOf(int slot) => Read<uint>($"{trace}.Records[{slot}].EndReason");

        Task WaitState(PackMLState state) => WaitUntilAsync(
            () => (PackMLState)Read<short>(status + ".PackMLOut.eStateCurrent") == state, $"SingleProcess to reach {state}");

        async Task Command(PackMLCommand command, PackMLState expected)
        {
            client.WriteValue(ctrl + ".RequestId", ++nextRequest);
            client.WriteValue(ctrl + ".PackMLIn.eCommand", (short)command);
            client.WriteValue(ctrl + ".PackMLIn.bCommandChangeRequest", true);
            await WaitState(expected);
            Assert.Equal(nextRequest, Read<uint>(status + ".ResponseId"));
            client.WriteValue(ctrl + ".PackMLIn.bCommandChangeRequest", false);
            await WaitUntilAsync(() => !Read<bool>(status + ".PackMLOut.bCommandAccepted"), "the command latch to clear");
        }

        async Task RejectStart(uint error, uint source)
        {
            await Command(PackMLCommand.Start, PackMLState.Aborted);
            Assert.Equal(error, Read<uint>(status + ".ErrorList[1].MainErrorId"));
            Assert.Equal(source, Read<uint>(status + ".ErrorList[1].SourceErrorId"));
            Assert.Equal((ushort)0, RecordCount());
            await Command(PackMLCommand.Clear, PackMLState.Stopped);
            await Command(PackMLCommand.Reset, PackMLState.Idle);
        }

        void WriteStep(int index, uint milliseconds, ushort cycle, ushort count)
        {
            string step = $"{param}.ProcessSteps[{index}]";
            client.WriteValue(step + ".RotateDirection", (ushort)1);
            client.WriteValue(step + ".RotateSpeed", 10d);
            client.WriteValue(step + ".ProcessTime", milliseconds);
            client.WriteValue(step + ".CycleControl", cycle);
            client.WriteValue(step + ".CycleCount", count);
        }
    }

    [Fact]
    public async Task Latest_chamber_publishes_the_plc_contract_and_accepts_service_commands()
    {
        using var root = new ProjectTestRoot();
        await using ProjectHost host = CreateHost(root);
        RunResult result = await host.RunAsync("Polar2ChamberMain");
        Assert.True(result.Outcome == RunOutcome.Started, result.Error);
        Assert.All(host.Current!.Workflows, workflow => Assert.True(workflow.Loaded, string.Join(", ", workflow.Diagnostics)));

        using var client = new AdsClient();
        client.Connect(AmsNetId.Local, Port);
        await WaitUntilAsync(() => ReadState("Module.SetMode") == PackMLState.Idle, "Module.SetMode to be Idle");

        Assert.Equal("PolarIIChamber", Read<string>("ModuleStatus.ModuleType"));
        Assert.Equal((ushort)50, Read<ushort>("ModuleStatus.Variable.PublishedCount"));
        Assert.Equal("ModuleMode", Read<string>("ModuleVariableList[1].Name"));
        Assert.Equal("0", Read<string>("ModuleVariableList[1].Value"));
        Assert.Equal(3017u, Read<uint>("ModuleConfigParamList[477].Id"));
        Assert.Equal(4092u, Read<uint>("ModuleConfigParamList[563].Id"));
        Assert.Equal(5001u, Read<uint>("ModuleConfigParamList[564].Id"));
        Assert.Equal(5007u, Read<uint>("ModuleConfigParamList[570].Id"));
        Assert.Equal(0u, Read<uint>("ModuleConfigParamList[571].Id"));
        Assert.Equal(0u, Read<uint>("ModuleConfigParamList[600].Id"));

        Assert.Equal(3441u, Read<uint>("ServiceStatus.Exhaust.FanAll.SupplyFlowPID.ServiceId"));
        Assert.Equal(3542u, Read<uint>("ServiceStatus.SideVentAll.Close.ServiceId"));
        Assert.Equal(3002u, Read<uint>("ServiceStatus.Holder.Vacuum.Off.ServiceId"));
        Assert.Equal(1030u, Read<uint>("ServiceStatus.Arm[1].NozzlePreflush.ServiceId"));
        Assert.Equal(0u, Read<uint>("ServiceStatus.Arm[4].NozzlePreflush.ServiceId"));
        Assert.Equal(3u, Read<uint>("ServiceStatus.Module.SingleProcess.ServiceId"));
        Assert.Equal(2304u, Read<uint>("ServiceStatus.Cup[4].Lift.DecoupleStop.ServiceId"));
        Assert.Equal(3203u, Read<uint>("ServiceStatus.OutsideRing.Rotate.MoveVelocityCW.ServiceId"));
        Assert.Equal(3204u, Read<uint>("ServiceStatus.OutsideRing.Rotate.MoveVelocityCCW.ServiceId"));
        for (int index = 1; index <= 4; index++)
        {
            uint increment = (uint)(index - 1) * 100;
            Assert.Equal(1031u + increment, Read<uint>($"ServiceStatus.Arm[{index}].ArmTest.ServiceId"));
            Assert.Equal(1032u + increment, Read<uint>($"ServiceStatus.Arm[{index}].ArmAlignTest.ServiceId"));
            Assert.Equal(1033u + increment, Read<uint>($"ServiceStatus.Arm[{index}].Lift.OPR.ServiceId"));
            Assert.Equal(2009u + increment, Read<uint>($"ServiceStatus.Cup[{index}].Lift.OPR.ServiceId"));
            AssertMissing($"ServiceParam.Arm[{index}].ArmTest.ArmIndex");
            AssertMissing($"ServiceParam.Arm[{index}].ArmAlignTest.ArmIndex");
        }

        foreach (string tree in new[] { "ServiceCtrl", "ServiceParam", "ServiceStatus" })
        {
            foreach (string name in new[] { "ArmTest", "ArmAlignTest", "DoNozzleClean", "DoNozzlePreflush" })
                AssertMissing($"{tree}.Module.{name}");

            for (int arm = 1; arm <= 4; arm++)
            for (int nozzle = 1; nozzle <= 3; nozzle++)
                AssertMissing($"{tree}.Arm[{arm}].Nozzle[{nozzle}].TemperatureControl");
        }

        Assert.Equal(AdsErrorCode.DeviceSymbolNotFound,
            client.TryCreateVariableHandle($"{Module}.ServiceCtrl.Arm[1].Rotate.MoveRecipe", out _));
        Assert.Equal(AdsErrorCode.DeviceSymbolNotFound,
            client.TryCreateVariableHandle($"{Module}.ServiceCtrl.Ffu", out _));
        Assert.Equal(0u, client.ReadValue("GVL_Module.Chamber_Control[2].ServiceStatus.Module.SetMode.ServiceId", typeof(uint)));

        const string initial = "Module.Initial";
        Send(initial, 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState(initial) == PackMLState.Aborted, "Initial to reject Disable mode");
        Assert.Equal(118u, Read<uint>("ServiceStatus.Module.Initial.ErrorList[1].MainErrorId"));

        client.WriteValue($"{Module}.ServiceParam.Module.SetMode.TargetMode", (ushort)1);
        Send("Module.SetMode", 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState("Module.SetMode") == PackMLState.Complete, "SetMode to complete");
        Assert.Equal(1u, Read<uint>("ServiceStatus.Module.SetMode.ResponseId"));
        await WaitUntilAsync(() => Read<string>("ModuleVariableList[1].Value") == "1", "Manual mode publication");

        const string configEntry = Module + ".ServiceParam.Module.SetConfig[1]";
        client.WriteValue($"{configEntry}.Id", 3017u);
        client.WriteValue($"{configEntry}.DataType", (short)2);
        client.WriteValue($"{configEntry}.Value", "45");
        const string nozzlePortConfig = Module + ".ServiceParam.Module.SetConfig[2]";
        client.WriteValue($"{nozzlePortConfig}.Id", 1018u);
        client.WriteValue($"{nozzlePortConfig}.DataType", (short)2);
        client.WriteValue($"{nozzlePortConfig}.Value", "20");
        Send("Module.SetConfig", 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState("Module.SetConfig") is PackMLState.Complete or PackMLState.Aborted, "SetConfig to finish");
        Assert.True(ReadState("Module.SetConfig") == PackMLState.Complete,
            $"SetConfig reported {Read<uint>("ServiceStatus.Module.SetConfig.ErrorList[1].MainErrorId")} "
            + $"for ECID {Read<uint>("ServiceStatus.Module.SetConfig.ErrorList[1].SourceErrorId")}.");
        Assert.Equal("45", Read<string>("ModuleConfigParamList[477].Value"));

        const string portPosition = "Arm[1].Rotate.NozzlePortPosition";
        const string liftTop = "Arm[1].Lift.TopPosition";
        Send(liftTop, 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState(liftTop) == PackMLState.Complete, "Arm lift to complete before rotation");
        await Release(liftTop);
        Send(liftTop, 2, PackMLCommand.Reset);
        await WaitUntilAsync(() => ReadState(liftTop) == PackMLState.Idle, "Arm lift to reset");
        Send(portPosition, 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState(portPosition) == PackMLState.Complete, "Arm rotation to Nozzle Port to complete");
        Assert.Equal("20.0", Read<string>("ModuleVariableList[3].Value"));

        Send("Module.EMGS", 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState("Module.EMGS") == PackMLState.Aborted, "EMGS to reject Manual mode");
        Assert.Equal("Not allowed in Mode 1 (Manual).", Read<string>("ServiceStatus.Module.EMGS.ErrorList[1].Message"));

        const string spin = "Holder.Rotate.MoveVelocityCW";
        Assert.Equal(3006u, Read<uint>($"ServiceStatus.{spin}.ServiceId"));
        Assert.Equal((uint)CompletionBehavior.ExecuteUntilExternalStop, Read<uint>($"ServiceStatus.{spin}.CompletionBehavior"));
        Send(spin, 1, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState(spin) == PackMLState.Execute, "Holder rotation to enter Execute");
        await Release(spin);
        Send(spin, 2, PackMLCommand.Stop);
        await WaitUntilAsync(() => ReadState(spin) == PackMLState.Stopped, "Holder rotation to stop");
        Assert.Equal(2u, Read<uint>($"ServiceStatus.{spin}.ResponseId"));

        await Release(initial);
        Send(initial, 2, PackMLCommand.Clear);
        await WaitUntilAsync(() => ReadState(initial) == PackMLState.Stopped, "Initial to clear the abort");
        await Release(initial);
        Send(initial, 3, PackMLCommand.Reset);
        await WaitUntilAsync(() => ReadState(initial) == PackMLState.Idle, "Initial to reset");
        await Release(initial);
        client.WriteValue($"{Module}.ServiceParam.Module.Initial.SwitchModeAfterFinish", (ushort)1);
        Send(initial, 4, PackMLCommand.Start);
        await WaitUntilAsync(() => ReadState(initial) == PackMLState.Execute, "Initial to enter Execute in Manual mode");
        // Allow the workflow to capture the accepted parameter, then change the next request's value.
        await Task.Delay(100);
        client.WriteValue($"{Module}.ServiceParam.Module.Initial.SwitchModeAfterFinish", (ushort)2);
        await WaitUntilAsync(() => ReadState(initial) == PackMLState.Complete, "Initial to complete", timeoutMs: 7000);
        await WaitUntilAsync(() => Read<string>("ModuleVariableList[1].Value") == "2", "accepted DryRun mode publication");

        T Read<T>(string path) => (T)client.ReadValue($"{Module}.{path}", typeof(T));

        void AssertMissing(string path) =>
            Assert.Equal(AdsErrorCode.DeviceSymbolNotFound, client.TryCreateVariableHandle($"{Module}.{path}", out _));

        PackMLState ReadState(string service) => (PackMLState)Read<short>($"ServiceStatus.{service}.PackMLOut.eStateCurrent");

        async Task Release(string service)
        {
            client.WriteValue($"{Module}.ServiceCtrl.{service}.PackMLIn.bCommandChangeRequest", false);
            await WaitUntilAsync(() => !Read<bool>($"ServiceStatus.{service}.PackMLOut.bCommandAccepted"), "request to be released");
        }

        void Send(string service, uint requestId, PackMLCommand command)
        {
            string control = $"{Module}.ServiceCtrl.{service}";
            client.WriteValue($"{control}.RequestId", requestId);
            client.WriteValue($"{control}.PackMLIn.eCommand", (short)command);
            client.WriteValue($"{control}.PackMLIn.bCommandChangeRequest", true);
        }
    }

    private static ProjectHost CreateHost(ProjectTestRoot root) =>
        new(
            Options.Create(new SimulatorOptions { ProjectsRoot = Path.Combine(TestPaths.SolutionRoot, "projects") }),
            Options.Create(new AdsOptions { Port = Port }),
            new TestHostEnvironment(root.Root),
            root.Hub,
            new ProjectStateStore(root.StatePath, NullLogger<ProjectStateStore>.Instance),
            root.LoggerFactory);
}
