using AdsPlcSimulator.Core.Plc;

namespace AdsPlcSimulator.Core.PackML.Behavior;

internal enum StepEndReason
{
    ExplicitlyCompleted = 1,
    TerminatedByServiceStop = 3,
    TerminatedByServiceAbort = 4,
}

internal sealed class ProcessTrace(SymbolTable symbols, string path)
{
    private readonly SymbolRef _trace = ModuleRules.Resolve(symbols, path);
    private readonly SymbolRef _count = ModuleRules.Resolve(symbols, path + ".RecordCount");
    private readonly SymbolRef _overflow = ModuleRules.Resolve(symbols, path + ".Overflow");
    private readonly ArrayType _records = ModuleRules.Resolve(symbols, path + ".Records").Type.Unaliased
        is ArrayType { Dimensions.Count: 1 } array
        ? array
        : throw new ServiceHostException($"{path}.Records must be a one-dimensional array.");
    private int _published;
    private bool _overflowed;
    private SymbolRef? _activeRecord;

    public void Begin(ProcessImage image)
    {
        _published = 0;
        _overflowed = false;
        _activeRecord = null;
        image.Write(_trace.Offset, new byte[_trace.Size], WriteSource.Workflow);
    }

    public void StartStep(ProcessImage image, string name, string utc)
    {
        if (_published >= _records.ElementCount)
        {
            if (!_overflowed)
            {
                image.WriteValue(_overflow, true, WriteSource.Workflow);
                _overflowed = true;
            }
            return;
        }

        SymbolRef record = ModuleRules.Resolve(symbols, $"{path}.Records[{_records.Dimensions[0].LowerBound + _published}]");
        var bytes = new byte[record.Size];
        Encode(record, bytes, "Name", name);
        Encode(record, bytes, "StartTimestamp", utc);
        image.Write(record.Offset, bytes, WriteSource.Workflow);
        _activeRecord = record;
        image.WriteValue(_count, ++_published, WriteSource.Workflow);
    }

    public void EndStep(ProcessImage image, string utc, StepEndReason reason)
    {
        if (_activeRecord is not { } record)
            return;

        byte[] bytes = image.Read(record.Offset, record.Size);
        Encode(record, bytes, "EndTimestamp", utc);
        Encode(record, bytes, "EndReason", (long)reason);
        image.Write(record.Offset, bytes, WriteSource.Workflow);
        _activeRecord = null;
    }

    private void Encode(SymbolRef record, byte[] bytes, string member, object value)
    {
        SymbolRef field = ModuleRules.Resolve(symbols, $"{record.Path}.{member}");
        ValueCodec.Encode(field.Type, value, bytes.AsSpan(field.Offset - record.Offset, field.Size));
    }
}
