'use strict';

/** §DO / FE §110 — PI Upload “Send to uploaded” without a file. */
module.exports = {
  async up(queryInterface, Sequelize) {
    const qt = await queryInterface.describeTable('quotations');
    if (!qt.pi_marked_uploaded) {
      await queryInterface.addColumn('quotations', 'pi_marked_uploaded', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false
      });
    }
    const oo = await queryInterface.describeTable('office_outside_records');
    if (!oo.pi_marked_uploaded) {
      await queryInterface.addColumn('office_outside_records', 'pi_marked_uploaded', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false
      });
    }
  },

  async down(queryInterface) {
    const qt = await queryInterface.describeTable('quotations');
    if (qt.pi_marked_uploaded) {
      await queryInterface.removeColumn('quotations', 'pi_marked_uploaded');
    }
    const oo = await queryInterface.describeTable('office_outside_records');
    if (oo.pi_marked_uploaded) {
      await queryInterface.removeColumn('office_outside_records', 'pi_marked_uploaded');
    }
  }
};
