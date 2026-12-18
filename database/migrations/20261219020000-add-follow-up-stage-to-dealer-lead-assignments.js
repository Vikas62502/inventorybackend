'use strict';

/** Calling Data follow-up stage (1–7), kept with the dealer assignment. */
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('dealer_lead_assignments');
    if (!table.follow_up_stage) {
      await queryInterface.addColumn('dealer_lead_assignments', 'follow_up_stage', {
        type: Sequelize.INTEGER,
        allowNull: true
      });
    }
    await queryInterface.sequelize.query(`
      UPDATE dealer_lead_assignments
         SET follow_up_stage = 1
       WHERE status = 'rescheduled'
         AND follow_up_stage IS NULL
    `);
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('dealer_lead_assignments');
    if (table.follow_up_stage) {
      await queryInterface.removeColumn('dealer_lead_assignments', 'follow_up_stage');
    }
  }
};
