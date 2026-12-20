import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../config/database';

export type UserNotificationType = 'visit' | 'new_lead' | 'follow_up';

interface UserNotificationAttributes {
  id: string;
  userId: string;
  type: UserNotificationType;
  title: string;
  body: string;
  visitId?: string | null;
  payload?: Record<string, unknown> | null;
  read: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

interface UserNotificationCreationAttributes
  extends Optional<UserNotificationAttributes, 'visitId' | 'payload' | 'read' | 'createdAt' | 'updatedAt'> {}

class UserNotification
  extends Model<UserNotificationAttributes, UserNotificationCreationAttributes>
  implements UserNotificationAttributes
{
  public id!: string;
  public userId!: string;
  public type!: UserNotificationType;
  public title!: string;
  public body!: string;
  public visitId!: string | null;
  public payload!: Record<string, unknown> | null;
  public read!: boolean;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

UserNotification.init(
  {
    id: {
      type: DataTypes.STRING(180),
      primaryKey: true
    },
    userId: {
      type: DataTypes.STRING(64),
      allowNull: false
    },
    type: {
      type: DataTypes.STRING(32),
      allowNull: false
    },
    title: {
      type: DataTypes.STRING(240),
      allowNull: false
    },
    body: {
      type: DataTypes.TEXT,
      allowNull: false
    },
    visitId: {
      type: DataTypes.STRING(64),
      allowNull: true
    },
    payload: {
      type: DataTypes.JSONB,
      allowNull: true
    },
    read: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false
    }
  },
  {
    sequelize,
    tableName: 'user_notifications',
    indexes: [
      { fields: ['userId', 'createdAt'] },
      { fields: ['userId', 'read'] }
    ]
  }
);

export default UserNotification;
