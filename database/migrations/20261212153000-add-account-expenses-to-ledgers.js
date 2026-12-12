'use strict';

/** §DM / FE §108 — Manage Others (`account_expenses`) separate from Vendor expense (`others`). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sub = await queryInterface.describeTable('subvendor_ledger');
    if (!sub.account_expenses) {
      await queryInterface.addColumn('subvendor_ledger', 'account_expenses', {
        type: Sequelize.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
      });
    }
    const oo = await queryInterface.describeTable('office_outside_ledger');
    if (!oo.account_expenses) {
      await queryInterface.addColumn('office_outside_ledger', 'account_expenses', {
        type: Sequelize.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
      });
    }
  },

  async down(queryInterface) {
    const sub = await queryInterface.describeTable('subvendor_ledger');
    if (sub.account_expenses) {
      await queryInterface.removeColumn('subvendor_ledger', 'account_expenses');
    }
    const oo = await queryInterface.describeTable('office_outside_ledger');
    if (oo.account_expenses) {
      await queryInterface.removeColumn('office_outside_ledger', 'account_expenses');
    }
  }
};
