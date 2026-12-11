import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

interface MetaLeadAdAttributes {
  id: string;
  metaLeadId: string;
  pageId?: string | null;
  formId?: string | null;
  formName?: string | null;
  fullName?: string | null;
  phoneNumber?: string | null;
  email?: string | null;
  fieldData?: object | null;
  createdTime?: Date | null;
  adId?: string | null;
  adName?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  adsetId?: string | null;
  rawResponse?: object | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface MetaLeadAdCreationAttributes
  extends Optional<
    MetaLeadAdAttributes,
    | 'id'
    | 'pageId'
    | 'formId'
    | 'formName'
    | 'fullName'
    | 'phoneNumber'
    | 'email'
    | 'fieldData'
    | 'createdTime'
    | 'adId'
    | 'adName'
    | 'campaignId'
    | 'campaignName'
    | 'adsetId'
    | 'rawResponse'
    | 'createdAt'
    | 'updatedAt'
  > {}

class MetaLeadAd
  extends Model<MetaLeadAdAttributes, MetaLeadAdCreationAttributes>
  implements MetaLeadAdAttributes
{
  public id!: string;
  public metaLeadId!: string;
  public pageId!: string | null;
  public formId!: string | null;
  public formName!: string | null;
  public fullName!: string | null;
  public phoneNumber!: string | null;
  public email!: string | null;
  public fieldData!: object | null;
  public createdTime!: Date | null;
  public adId!: string | null;
  public adName!: string | null;
  public campaignId!: string | null;
  public campaignName!: string | null;
  public adsetId!: string | null;
  public rawResponse!: object | null;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

MetaLeadAd.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true
    },
    metaLeadId: {
      type: DataTypes.STRING(128),
      allowNull: false,
      unique: true,
      field: 'meta_lead_id'
    },
    pageId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'page_id'
    },
    formId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'form_id'
    },
    formName: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'form_name'
    },
    fullName: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'full_name'
    },
    phoneNumber: {
      type: DataTypes.STRING(64),
      allowNull: true,
      field: 'phone_number'
    },
    email: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    fieldData: {
      type: DataTypes.JSONB,
      allowNull: true,
      field: 'field_data'
    },
    createdTime: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'created_time'
    },
    adId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'ad_id'
    },
    adName: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'ad_name'
    },
    campaignId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'campaign_id'
    },
    campaignName: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'campaign_name'
    },
    adsetId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'adset_id'
    },
    rawResponse: {
      type: DataTypes.JSONB,
      allowNull: true,
      field: 'raw_response'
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
    tableName: 'meta_lead_ads',
    timestamps: true,
    indexes: [
      { unique: true, fields: ['meta_lead_id'], name: 'uq_meta_lead_ads_meta_lead_id' },
      { fields: ['form_id'], name: 'idx_meta_lead_ads_form_id' },
      { fields: ['page_id'], name: 'idx_meta_lead_ads_page_id' }
    ]
  }
);

export default MetaLeadAd;
