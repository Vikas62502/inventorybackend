import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

interface DeepcallCallReportAttributes {
  id: string;
  callId: string;
  callStatus?: number | null;
  cType?: string | null;
  did?: string | null;
  campId?: number | null;
  userId?: string | null;
  cNumber?: string | null;
  masterAgent?: number | null;
  firstAttended?: string | null;
  talkDuration?: number | null;
  lastFirstDuration?: number | null;
  ivrSTime?: string | null;
  ivrETime?: string | null;
  exitCode?: number | null;
  payload: object;
  receivedAt: Date;
  updatedAt?: Date;
}

interface DeepcallCallReportCreationAttributes
  extends Optional<
    DeepcallCallReportAttributes,
    | 'callStatus'
    | 'cType'
    | 'did'
    | 'campId'
    | 'userId'
    | 'cNumber'
    | 'masterAgent'
    | 'firstAttended'
    | 'talkDuration'
    | 'lastFirstDuration'
    | 'ivrSTime'
    | 'ivrETime'
    | 'exitCode'
    | 'receivedAt'
    | 'updatedAt'
  > {}

class DeepcallCallReport
  extends Model<DeepcallCallReportAttributes, DeepcallCallReportCreationAttributes>
  implements DeepcallCallReportAttributes
{
  public id!: string;
  public callId!: string;
  public callStatus!: number | null;
  public cType!: string | null;
  public did!: string | null;
  public campId!: number | null;
  public userId!: string | null;
  public cNumber!: string | null;
  public masterAgent!: number | null;
  public firstAttended!: string | null;
  public talkDuration!: number | null;
  public lastFirstDuration!: number | null;
  public ivrSTime!: string | null;
  public ivrETime!: string | null;
  public exitCode!: number | null;
  public payload!: object;
  public receivedAt!: Date;
  public updatedAt!: Date;
}

DeepcallCallReport.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      defaultValue: DataTypes.UUIDV4
    },
    callId: {
      type: DataTypes.STRING(128),
      allowNull: false,
      unique: true,
      field: 'call_id'
    },
    callStatus: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'call_status'
    },
    cType: {
      type: DataTypes.STRING(16),
      allowNull: true,
      field: 'c_type'
    },
    did: {
      type: DataTypes.STRING(64),
      allowNull: true
    },
    campId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'camp_id'
    },
    userId: {
      type: DataTypes.STRING(64),
      allowNull: true,
      field: 'user_id'
    },
    cNumber: {
      type: DataTypes.STRING(32),
      allowNull: true,
      field: 'c_number'
    },
    masterAgent: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'master_agent'
    },
    firstAttended: {
      type: DataTypes.STRING(32),
      allowNull: true,
      field: 'first_attended'
    },
    talkDuration: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'talk_duration'
    },
    lastFirstDuration: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'last_first_duration'
    },
    ivrSTime: {
      type: DataTypes.STRING(32),
      allowNull: true,
      field: 'ivr_s_time'
    },
    ivrETime: {
      type: DataTypes.STRING(32),
      allowNull: true,
      field: 'ivr_e_time'
    },
    exitCode: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'exit_code'
    },
    payload: {
      type: DataTypes.JSONB,
      allowNull: false
    },
    receivedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
      field: 'received_at'
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: 'updated_at'
    }
  },
  {
    sequelize,
    tableName: 'deepcall_call_reports',
    timestamps: true,
    createdAt: 'received_at',
    updatedAt: 'updated_at',
    indexes: [
      { fields: ['call_id'], unique: true, name: 'uq_deepcall_call_reports_call_id' },
      { fields: ['c_number'], name: 'idx_deepcall_call_reports_c_number' },
      { fields: ['received_at'], name: 'idx_deepcall_call_reports_received_at' },
      { fields: ['c_type'], name: 'idx_deepcall_call_reports_c_type' }
    ]
  }
);

export default DeepcallCallReport;
