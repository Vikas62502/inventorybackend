import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

export type OfficeOutsideFileType = 'loan' | 'cash' | 'mix';
export type OfficeOutsideStatus = 'draft' | 'sent_to_accounts' | 'sent_to_outside';
export type OfficeOutsidePaymentStatus = 'pending' | 'partial' | 'completed';

interface OfficeOutsideRecordAttributes {
  id: string;
  vendorId: string | null;
  customerName: string;
  customerMobile: string;
  address: string;
  city: string;
  systemKw: number;
  subtotal: number;
  loanAmount: number;
  cashAmount: number;
  bankFees: number;
  fileType: OfficeOutsideFileType | null;
  status: OfficeOutsideStatus;
  paymentStatus: OfficeOutsidePaymentStatus;
  paymentMode: string | null;
  installmentsJson: unknown[] | null;
  sentToAccountsAt: Date | null;
  sentToAccountsBy: string | null;
  sentToOutsideAt: Date | null;
  slipItems: unknown[] | null;
  slipNotes: string;
  notes: string;
  /** §DB — Accounts PI object keys (presigned on read). */
  piUploadUrls: string[];
  piUploadUrl: string | null;
  /** §DO — Send to uploaded without a file. */
  piMarkedUploaded: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface OfficeOutsideRecordCreationAttributes
  extends Optional<
    OfficeOutsideRecordAttributes,
    | 'id'
    | 'vendorId'
    | 'customerMobile'
    | 'address'
    | 'city'
    | 'systemKw'
    | 'subtotal'
    | 'loanAmount'
    | 'cashAmount'
    | 'bankFees'
    | 'fileType'
    | 'status'
    | 'paymentStatus'
    | 'paymentMode'
    | 'installmentsJson'
    | 'sentToAccountsAt'
    | 'sentToAccountsBy'
    | 'sentToOutsideAt'
    | 'slipItems'
    | 'slipNotes'
    | 'notes'
    | 'piUploadUrls'
    | 'piUploadUrl'
    | 'piMarkedUploaded'
    | 'createdBy'
    | 'updatedBy'
    | 'createdAt'
    | 'updatedAt'
  > {}

class OfficeOutsideRecord
  extends Model<OfficeOutsideRecordAttributes, OfficeOutsideRecordCreationAttributes>
  implements OfficeOutsideRecordAttributes {
  public id!: string;
  public vendorId!: string | null;
  public customerName!: string;
  public customerMobile!: string;
  public address!: string;
  public city!: string;
  public systemKw!: number;
  public subtotal!: number;
  public loanAmount!: number;
  public cashAmount!: number;
  public bankFees!: number;
  public fileType!: OfficeOutsideFileType | null;
  public status!: OfficeOutsideStatus;
  public paymentStatus!: OfficeOutsidePaymentStatus;
  public paymentMode!: string | null;
  public installmentsJson!: unknown[] | null;
  public sentToAccountsAt!: Date | null;
  public sentToAccountsBy!: string | null;
  public sentToOutsideAt!: Date | null;
  public slipItems!: unknown[] | null;
  public slipNotes!: string;
  public notes!: string;
  public piUploadUrls!: string[];
  public piUploadUrl!: string | null;
  public piMarkedUploaded!: boolean;
  public createdBy!: string | null;
  public updatedBy!: string | null;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

OfficeOutsideRecord.init(
  {
    // §DA — Quotation ID is OO-XXXXXXXX (STRING), never UUIDV4 default.
    id: { type: DataTypes.STRING(64), primaryKey: true },
    vendorId: { type: DataTypes.UUID, allowNull: true, field: 'vendor_id' },
    customerName: {
      type: DataTypes.STRING(255),
      allowNull: false,
      defaultValue: '',
      field: 'customer_name'
    },
    customerMobile: {
      type: DataTypes.STRING(32),
      allowNull: false,
      defaultValue: '',
      field: 'customer_mobile'
    },
    address: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    city: { type: DataTypes.STRING(128), allowNull: false, defaultValue: '' },
    systemKw: {
      type: DataTypes.DECIMAL(10, 3),
      allowNull: false,
      defaultValue: 0,
      field: 'system_kw'
    },
    subtotal: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
      defaultValue: 0
    },
    loanAmount: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      field: 'loan_amount'
    },
    cashAmount: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      field: 'cash_amount'
    },
    bankFees: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
      defaultValue: 0,
      field: 'bank_fees'
    },
    fileType: {
      type: DataTypes.STRING(16),
      allowNull: true,
      field: 'file_type'
    },
    status: {
      type: DataTypes.STRING(32),
      allowNull: false,
      defaultValue: 'draft'
    },
    paymentStatus: {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: 'pending',
      field: 'payment_status'
    },
    paymentMode: {
      type: DataTypes.STRING(30),
      allowNull: true,
      field: 'payment_mode'
    },
    installmentsJson: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: 'installments_json'
    },
    sentToAccountsAt: { type: DataTypes.DATE, allowNull: true, field: 'sent_to_accounts_at' },
    sentToAccountsBy: {
      type: DataTypes.STRING(50),
      allowNull: true,
      field: 'sent_to_accounts_by'
    },
    sentToOutsideAt: { type: DataTypes.DATE, allowNull: true, field: 'sent_to_outside_at' },
    slipItems: { type: DataTypes.JSONB, allowNull: true, field: 'slip_items' },
    slipNotes: { type: DataTypes.TEXT, allowNull: false, defaultValue: '', field: 'slip_notes' },
    notes: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    piUploadUrls: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: 'pi_upload_urls'
    },
    piUploadUrl: { type: DataTypes.TEXT, allowNull: true, field: 'pi_upload_url' },
    piMarkedUploaded: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: 'pi_marked_uploaded'
    },
    createdBy: { type: DataTypes.STRING(50), allowNull: true, field: 'created_by' },
    updatedBy: { type: DataTypes.STRING(50), allowNull: true, field: 'updated_by' }
  },
  {
    sequelize,
    tableName: 'office_outside_records',
    underscored: true,
    timestamps: true,
    freezeTableName: true,
    indexes: [
      {
        name: 'office_outside_mobile_unique',
        unique: true,
        fields: ['customer_mobile'],
        where: sequelize.literal('length(customer_mobile) = 10')
      },
      { name: 'office_outside_records_vendor_idx', fields: ['vendor_id'] },
      { name: 'office_outside_records_sent_accounts_idx', fields: ['sent_to_accounts_at'] },
      { name: 'office_outside_records_sent_outside_idx', fields: ['sent_to_outside_at'] }
    ]
  }
);

export default OfficeOutsideRecord;
