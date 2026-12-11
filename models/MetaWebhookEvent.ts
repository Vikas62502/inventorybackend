import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

export type MetaWebhookEventStatus = 'pending' | 'processing' | 'processed' | 'failed' | 'ignored';

interface MetaWebhookEventAttributes {
  id: string;
  pageId?: string | null;
  field: string;
  leadgenId?: string | null;
  formId?: string | null;
  adId?: string | null;
  payload: object;
  payloadHash: string;
  processingStatus: MetaWebhookEventStatus | string;
  attempts: number;
  lastError?: string | null;
  receivedAt: Date;
  processedAt?: Date | null;
  nextAttemptAt?: Date | null;
  processingStartedAt?: Date | null;
  updatedAt?: Date;
  requeueCount?: number;
  lastRequeuedAt?: Date | null;
  lastRequeuedBy?: string | null;
}

interface MetaWebhookEventCreationAttributes
  extends Optional<
    MetaWebhookEventAttributes,
    | 'pageId'
    | 'leadgenId'
    | 'formId'
    | 'adId'
    | 'processingStatus'
    | 'attempts'
    | 'lastError'
    | 'receivedAt'
    | 'processedAt'
    | 'nextAttemptAt'
    | 'processingStartedAt'
    | 'updatedAt'
    | 'requeueCount'
    | 'lastRequeuedAt'
    | 'lastRequeuedBy'
  > {}

class MetaWebhookEvent
  extends Model<MetaWebhookEventAttributes, MetaWebhookEventCreationAttributes>
  implements MetaWebhookEventAttributes
{
  public id!: string;
  public pageId!: string | null;
  public field!: string;
  public leadgenId!: string | null;
  public formId!: string | null;
  public adId!: string | null;
  public payload!: object;
  public payloadHash!: string;
  public processingStatus!: string;
  public attempts!: number;
  public lastError!: string | null;
  public receivedAt!: Date;
  public processedAt!: Date | null;
  public nextAttemptAt!: Date | null;
  public processingStartedAt!: Date | null;
  public updatedAt!: Date;
  public requeueCount!: number;
  public lastRequeuedAt!: Date | null;
  public lastRequeuedBy!: string | null;
}

MetaWebhookEvent.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true
    },
    pageId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'page_id'
    },
    field: {
      type: DataTypes.STRING(64),
      allowNull: false
    },
    leadgenId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'leadgen_id'
    },
    formId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'form_id'
    },
    adId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'ad_id'
    },
    payload: {
      type: DataTypes.JSONB,
      allowNull: false
    },
    payloadHash: {
      type: DataTypes.STRING(64),
      allowNull: false,
      field: 'payload_hash'
    },
    processingStatus: {
      type: DataTypes.STRING(32),
      allowNull: false,
      defaultValue: 'pending',
      field: 'processing_status'
    },
    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0
    },
    lastError: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: 'last_error'
    },
    receivedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
      field: 'received_at'
    },
    processedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'processed_at'
    },
    nextAttemptAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'next_attempt_at'
    },
    processingStartedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'processing_started_at'
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
      field: 'updated_at'
    },
    requeueCount: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      field: 'requeue_count'
    },
    lastRequeuedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'last_requeued_at'
    },
    lastRequeuedBy: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: 'last_requeued_by'
    }
  },
  {
    sequelize,
    tableName: 'meta_webhook_events',
    timestamps: false,
    indexes: [
      { fields: ['processing_status'], name: 'idx_meta_webhook_events_status' },
      { fields: ['received_at'], name: 'idx_meta_webhook_events_received_at' },
      { fields: ['page_id'], name: 'idx_meta_webhook_events_page_id' }
    ]
  }
);

export default MetaWebhookEvent;
