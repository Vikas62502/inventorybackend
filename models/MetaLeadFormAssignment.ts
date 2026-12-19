import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

interface MetaLeadFormAssignmentAttributes {
  formId: string;
  formName?: string | null;
  enabled: boolean;
  dealerIds: string[];
  activeLimitPerDealer: number;
  batchId?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface MetaLeadFormAssignmentCreationAttributes
  extends Optional<
    MetaLeadFormAssignmentAttributes,
    'formName' | 'enabled' | 'dealerIds' | 'activeLimitPerDealer' | 'batchId' | 'createdAt' | 'updatedAt'
  > {}

class MetaLeadFormAssignment
  extends Model<MetaLeadFormAssignmentAttributes, MetaLeadFormAssignmentCreationAttributes>
  implements MetaLeadFormAssignmentAttributes
{
  public formId!: string;
  public formName!: string | null;
  public enabled!: boolean;
  public dealerIds!: string[];
  public activeLimitPerDealer!: number;
  public batchId!: string | null;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

MetaLeadFormAssignment.init(
  {
    formId: {
      type: DataTypes.STRING(128),
      primaryKey: true,
      field: 'form_id'
    },
    formName: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'form_name'
    },
    enabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false
    },
    dealerIds: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: 'dealer_ids'
    },
    activeLimitPerDealer: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
      field: 'active_limit_per_dealer'
    },
    batchId: {
      type: DataTypes.STRING(50),
      allowNull: true,
      field: 'batch_id'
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
    tableName: 'meta_lead_form_assignments',
    timestamps: true
  }
);

export default MetaLeadFormAssignment;
