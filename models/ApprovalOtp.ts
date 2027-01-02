import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

export type ApprovalOtpRecipient = 'kamlesh' | 'sunil' | 'hr' | 'mohan';
/** `assignee` = metering_step OTP sent to a Metering-access user (see `recipientUserId`). */
export type ApprovalOtpRecipientKey = ApprovalOtpRecipient | 'assignee' | 'visitor';
export type ApprovalOtpPurpose =
  | 'approve'
  | 'file_login_unlock'
  | 'metering_step'
  | 'installation_submit'
  | 'visit_action'
  | 'accounts_profit_unlock'
  | 'customer_transfer';

interface ApprovalOtpAttributes {
  id: number;
  quotationId: string;
  otp: string;
  recipientKey: ApprovalOtpRecipientKey;
  recipientUserId?: string | null;
  /** visit_action only — part of the unique key (quotation_id, purpose, visit_id). */
  visitId?: string | null;
  /** Human step name sent by the FE (e.g. "Move to WCC Pending"). */
  stepLabel?: string | null;
  mobileNumber: string;
  purpose: ApprovalOtpPurpose;
  expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

type ApprovalOtpCreation = Optional<
  ApprovalOtpAttributes,
  'id' | 'purpose' | 'recipientUserId' | 'visitId' | 'stepLabel' | 'createdAt' | 'updatedAt'
>;

class ApprovalOtp
  extends Model<ApprovalOtpAttributes, ApprovalOtpCreation>
  implements ApprovalOtpAttributes
{
  public id!: number;
  public quotationId!: string;
  public otp!: string;
  public recipientKey!: ApprovalOtpRecipientKey;
  public recipientUserId!: string | null;
  public visitId!: string | null;
  public stepLabel!: string | null;
  public mobileNumber!: string;
  public purpose!: ApprovalOtpPurpose;
  public expiresAt!: Date;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

ApprovalOtp.init(
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    quotationId: {
      type: DataTypes.STRING(50),
      allowNull: false,
      field: 'quotation_id'
    },
    otp: {
      type: DataTypes.STRING(4),
      allowNull: false
    },
    recipientKey: {
      type: DataTypes.STRING(20),
      allowNull: false,
      field: 'recipient_key'
    },
    recipientUserId: {
      type: DataTypes.STRING(64),
      allowNull: true,
      field: 'recipient_user_id'
    },
    visitId: {
      type: DataTypes.STRING(64),
      allowNull: true,
      field: 'visit_id'
    },
    stepLabel: {
      type: DataTypes.STRING(160),
      allowNull: true,
      field: 'step_label'
    },
    mobileNumber: {
      type: DataTypes.STRING(15),
      allowNull: false,
      field: 'mobile_number'
    },
    purpose: {
      type: DataTypes.STRING(40),
      allowNull: false,
      defaultValue: 'approve',
      field: 'purpose'
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: 'expires_at'
    }
  },
  {
    sequelize,
    tableName: 'approval_otps',
    timestamps: true,
    underscored: true,
    indexes: [
      // Unique (quotation_id, purpose, COALESCE(visit_id,'')) is created in sequelizeBootstrap.
      { fields: ['quotation_id', 'purpose'] },
      { fields: ['expires_at'] }
    ]
  }
);

export default ApprovalOtp;
