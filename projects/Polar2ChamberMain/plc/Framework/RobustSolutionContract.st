// Public framework declarations from RobustSolution 1.0.0.36 (PLC commit 47bead0).

{attribute 'qualified_only'}
{attribute 'strict'}
TYPE E_AlarmAckCommand :
(
    None := 0,
    AcknowledgeOne := 1,
    AcknowledgeAll := 2
);
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
TYPE E_AlarmAckError :
(
    None := 0,
    InvalidRequestId := 1,
    DuplicateRequest := 2,
    InvalidCommand := 3,
    AlarmNotFound := 4
);
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
TYPE E_AlarmResetCommand :
(
    None := 0,
    ResetOne := 1,
    ResetAll := 2
);
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
TYPE E_AlarmResetError :
(
    None := 0,
    InvalidRequestId := 1,
    DuplicateRequest := 2,
    InvalidCommand := 3,
    AlarmNotFound := 4,
    NotResettable := 5
);
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
{attribute 'to_string'}
TYPE E_ConfigDataType :
(
    Unknown := 0,
    Boolean,
    Integer32,
    UnsignedInteger32,
    Float32,
    Float64,
    String80,
    Integer8,
    UnsignedInteger8,
    Integer16,
    UnsignedInteger16
);
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
{attribute 'to_string'}
TYPE E_DescriptorType :
(
    Integer_32bit := 1, // TwinCAT DINT, CSharp int
    Float_32bit,        // TwinCAT REAL, CSharp float
    String_80byte,
    DateTime,   // ex: YYYYMMDDHHMMSSUU
    Boolean,
    Unsigned_32bit,
    Float_64bit,
    Integer_8bit,
    Unsigned_8bit,
    Integer_16bit,
    Unsigned_16bit
);
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
{attribute 'to_string'}
TYPE E_MaterialOperateState :
(
    NotApplicable := 0,
    Pending,
    Processing,
    Completed,
    Failed
);
END_TYPE

{attribute 'qualified_only'}
TYPE E_PackMLCommand :
(
    None        := 0,
    Reset       := 1,
    Start       := 2,
    Stop        := 3,
    Hold        := 4,
    Unhold      := 5,
    Suspend     := 6,
    Unsuspend   := 7,
    Abort       := 8,
    Clear       := 9
);
END_TYPE

TYPE E_PackMLErrorID :
(
    NoError := 0,
    CommandNotAllowedInActiveMode := 1001,
    ClearNotAllowedFromCurrentState := 1002,
    ResetNotAllowedFromCurrentState := 1003,
    StartNotAllowedFromCurrentState := 1004,
    StopNotAllowedFromCurrentState := 1005,
    HoldNotAllowedFromCurrentState := 1006,
    UnholdNotAllowedFromCurrentState := 1007,
    SuspendNotAllowedFromCurrentState := 1008,
    UnsuspendNotAllowedFromCurrentState := 1009,
    AbortNotAllowedFromCurrentState := 1010,
    ModeNotSupported := 2001,
    ModeAlreadyActive := 2002,
    ModeChangeNotAllowedFromCurrentState := 2003,
    ModeDoesNotSupportCurrentState := 2004
) UDINT;
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
{attribute 'to_string'}
TYPE E_PackMLMode :
(
    Unknown := 0,
    DryRun,
    Production
)UINT;
END_TYPE

{attribute 'qualified_only'}
TYPE E_PackMLState :
(
    Undefined       := 0,
    Clearing        := 1,
    Stopped         := 2,
    Starting        := 3,
    Idle            := 4,
    Suspended       := 5,
    Execute         := 6,
    Stopping        := 7,
    Aborting        := 8,
    Aborted         := 9,
    Holding         := 10,
    Held            := 11,
    Unholding       := 12,
    Suspending      := 13,
    Unsuspending    := 14,
    Resetting       := 15,
    Completing      := 16,
    Complete        := 17
);
END_TYPE

TYPE E_ServiceCompletionBehavior :
(
    Unknown := 0,
    NaturalCompletion := 1,
    ExecuteUntilExternalStop := 2
) UDINT;
END_TYPE

TYPE E_ServiceTimeRecordEndReason :
(
    Active := 0,
    ExplicitlyCompleted := 1,
    TerminatedByServiceComplete := 2,
    TerminatedByServiceStop := 3,
    TerminatedByServiceAbort := 4
) UDINT;
END_TYPE

{attribute 'qualified_only'}
{attribute 'strict'}
{attribute 'to_string'}
TYPE E_Severity :
(
    Alarm := 1,
    Warning := 2,
    ManualResetAlarm := 3
);
END_TYPE

TYPE ST_AlarmAckRequest :
STRUCT
    RequestId : UDINT;
    Command : E_AlarmAckCommand;
    MainErrorId : UDINT;
    ServiceId : UDINT;
    bChangeRequest : BOOL;
END_STRUCT
END_TYPE

TYPE ST_AlarmResetRequest :
STRUCT
    RequestId : UDINT;
    Command : E_AlarmResetCommand;
    MainErrorId : UDINT;
    ServiceId : UDINT;
    ChangeRequest : BOOL;
END_STRUCT
END_TYPE

TYPE ST_ConfigParamDescriptor EXTENDS ST_ExtDescriptor :
STRUCT
    IsBound : BOOL;
    HasLimits : BOOL;
    LowerLimit : LREAL;
    UpperLimit : LREAL;
END_STRUCT
END_TYPE

TYPE ST_EmptyServiceParam :
STRUCT
    bDummyValue : BOOL; // To avoid 0 size check error during Service Coordinator Registration
END_STRUCT
END_TYPE

TYPE ST_ExtAlarm :
STRUCT
    ModuleId : UDINT;
    ServiceId : UDINT;
    MainErrorId : UDINT;
    SourceErrorId : UDINT;
    Message : STRING;
    Path : STRING(255);
    Severity : E_Severity;
    DateTime : STRING(20);  // First occurrence of the current alarm lifecycle. ex: YYYYMMDDHHMMSSUUU
    Active : BOOL;
    Acknowledged : BOOL;
    OccurrenceCount : UDINT;
END_STRUCT
END_TYPE

TYPE ST_ExtDescriptor :
STRUCT
    Id : UDINT;
    Name : STRING(80);
    DataType : E_DescriptorType;
    Unit : STRING(10);
    Value : STRING(80);
END_STRUCT
END_TYPE

TYPE ST_MaterialContext :
STRUCT
    Id : STRING(80);
    OperationState : E_MaterialOperateState;
    // Add other information of wafer...
END_STRUCT
END_TYPE

TYPE ST_ModuleAlarmStatus :
STRUCT
    AckResponseId : UDINT;
    AckAccepted : BOOL;
    AckError : E_AlarmAckError;
    ConfiguredLatchedCount : UINT;
    ServiceLatchedCount : UINT;
    Overflow : BOOL;
    HookLatchedCount : UINT;
    DuplicateId : UDINT;
    ResetResponseId : UDINT;
    ResetAccepted : BOOL;
    ResetError : E_AlarmResetError;
    ResetClearedCount : UINT;
END_STRUCT
END_TYPE

TYPE ST_ModuleCtrl :
STRUCT
    RequestId : UDINT;
    PackMLIn : ST_PML_Base_In;

    AlarmAckRequest : ST_AlarmAckRequest;
    AlarmResetRequest : ST_AlarmResetRequest;
END_STRUCT
END_TYPE

TYPE ST_ModuleDataStatus :
STRUCT
    PublishedCount : UINT;
    Overflow : BOOL;
    DuplicateId : UDINT;
END_STRUCT
END_TYPE

TYPE ST_ModuleStatus :
STRUCT
    ModuleId : UDINT;
    Enabled : BOOL;
    IsControlSourceAlive : BOOL;
    ModuleType : STRING(16);

    ResponseId : UDINT;
    PackMLOut : ST_PML_Base_Out;

    Alarm : ST_ModuleAlarmStatus;

    Data : ST_ModuleDataStatus;
    Variable : ST_ModuleVariableStatus;

    // Array index is storage only; EndpointId is the external identity.
    WaferStatusList : ARRAY [1..Param_Config.MaxTransferEndpoint] OF ST_WaferStatus;
END_STRUCT
END_TYPE

TYPE ST_ModuleVariableStatus :
STRUCT
    PublishedCount : UINT;
    Overflow : BOOL;
    DuplicateId : UDINT;
END_STRUCT
END_TYPE

TYPE ST_Module_CtrlStatus_Base :
STRUCT
    HeartbeatIndex : UDINT;
    ModuleCtrl : ST_ModuleCtrl;
    ModuleStatus : ST_ModuleStatus;
    ModuleVariableList : ARRAY[1..Param_Config.MaxModuleVariable] OF ST_ExtDescriptor;  // SVID
    ModuleAlarmList : ARRAY[1..Param_Config.MaxPublishedModuleAlarms] OF ST_ExtAlarm;   // ALID
    ModuleDataList : ARRAY[1..Param_Config.MaxModuleData] OF ST_ExtDescriptor;          // DVID
    ModuleConfigParamList : ARRAY[1..Param_Config.MaxConfigParamPerModule] OF ST_ConfigParamDescriptor; // ECID
END_STRUCT
END_TYPE

TYPE ST_PML_Base_In :
STRUCT
    eCommand                : E_PackMLCommand := E_PackMLCommand.None;
    bCommandChangeRequest   : BOOL;
    eMode                   : T_PackMLMode := E_PackMLMode.Unknown;
    bModeChangeRequest  : BOOL;
END_STRUCT
END_TYPE

TYPE ST_PML_Base_Out :
STRUCT
    eStateCurrent       : E_PackMLState := E_PackMLState.Undefined;
    eStatePrevious      : E_PackMLState := E_PackMLState.Undefined;
    eModeCurrent        : T_PackMLMode := E_PackMLMode.Unknown;
    eModePrevious       : T_PackMLMode := E_PackMLMode.Unknown;

    bCommandAccepted    : BOOL;
    bCommandRejected    : BOOL;
    eStateErrorID       : E_PackMLErrorID := E_PackMLErrorID.NoError;

    bModeChanged        : BOOL;
    bModeChangeRejected : BOOL;
    eModeErrorID        : E_PackMLErrorID := E_PackMLErrorID.NoError;
END_STRUCT
END_TYPE

TYPE ST_ServiceCtrl :
STRUCT
    RequestId : UDINT;
    PackMLIn : ST_PML_Base_In;
    // Upper controllers change AliveIndex periodically while an externally-stopped
    // Service is executing. AliveTimeout = T#0S disables the watchdog.
    AliveIndex : UDINT;
    AliveTimeout : TIME;
END_STRUCT
END_TYPE

TYPE ST_ServiceDataStatus :
STRUCT
    Count : UINT;
    Overflow : BOOL;
    DataList : ARRAY[1..Param_Config.MaxServiceData] OF ST_ExtDescriptor;
END_STRUCT
END_TYPE

TYPE ST_ServiceStatus :
STRUCT
    ResponseId : UDINT;
    PackMLOut : ST_PML_Base_Out;
    TimeCollection : ST_ServiceTimeCollectionStatus;
    CompletionBehavior : E_ServiceCompletionBehavior;
    ServiceId : UDINT;
    ErrorList : ARRAY[1..Param_Config.MaxServiceError] OF ST_ExtAlarm;
    Data : ST_ServiceDataStatus;
END_STRUCT
END_TYPE

TYPE ST_ServiceStepTimeInfo :
STRUCT
    Name : STRING(80);

    // UTC timestamp formatted as YYYYMMDDHHMMSSUUU.
    StartTimestamp : STRING(20);
    // Empty while this record is active.
    EndTimestamp : STRING(20);
    EndReason : E_ServiceTimeRecordEndReason;
END_STRUCT
END_TYPE

TYPE ST_ServiceTimeCollectionStatus :
STRUCT
    RecordCount : UINT;
    // The first records are preserved when capacity is exhausted.
    Overflow : BOOL;
    Records : ARRAY[1..Param_Config.MaxServiceTimeRecords] OF ST_ServiceStepTimeInfo;
END_STRUCT
END_TYPE

TYPE ST_SetConfigParamParam :
STRUCT
    Id : UDINT;
    DataType : E_ConfigDataType;
    Value : STRING(80);
END_STRUCT
END_TYPE

TYPE ST_WaferStatus :
STRUCT
    // Managed by module
    // Non-zero and unique within one Module; array index is storage only.
    EndpointId : UDINT;
    EndpointName : STRING(80);
    MaterialContext : ST_MaterialContext;
END_STRUCT
END_TYPE

TYPE T_PackMLMode :
UINT;
END_TYPE

TYPE T_SetConfigParamList :
ARRAY[1..Param_Config.MaxConfigParamPerModule] OF ST_SetConfigParamParam;
END_TYPE
