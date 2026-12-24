import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

interface LoginOtpAttributes {
  id: number;
  accountType: string;
  accountId: string;
  otpHash: string;
  channel: string;
  destinationMasked: string;
  attempts: number;
  expiresAt: Date;
  consumedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

type LoginOtpCreation = Optional<
  LoginOtpAttributes,
  'id' | 'attempts' | 'consumedAt' | 'createdAt' | 'updatedAt'
>;

class LoginOtp extends Model<LoginOtpAttributes, LoginOtpCreation> implements LoginOtpAttributes {
  public id!: number;
  public accountType!: string;
  public accountId!: string;
  public otpHash!: string;
  public channel!: string;
  public destinationMasked!: string;
  public attempts!: number;
  public expiresAt!: Date;
  public consumedAt!: Date | null;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

LoginOtp.init(
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    accountType: {
      type: DataTypes.STRING(40),
      allowNull: false,
      field: 'account_type'
    },
    accountId: {
      type: DataTypes.STRING(64),
      allowNull: false,
      field: 'account_id'
    },
    otpHash: {
      type: DataTypes.STRING(128),
      allowNull: false,
      field: 'otp_hash'
    },
    channel: {
      type: DataTypes.STRING(16),
      allowNull: false
    },
    destinationMasked: {
      type: DataTypes.STRING(160),
      allowNull: false,
      field: 'destination_masked'
    },
    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: 'expires_at'
    },
    consumedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'consumed_at'
    },
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: 'created_at'
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: 'updated_at'
    }
  },
  {
    sequelize,
    tableName: 'login_otps',
    timestamps: true,
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    freezeTableName: true
  }
);

export default LoginOtp;
