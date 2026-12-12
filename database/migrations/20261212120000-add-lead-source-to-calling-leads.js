'use strict';

/** §DJ / FE §105 — custom calling lead dropdown (distinct from batch source_type). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('calling_leads');
    if (!table.lead_source) {
      await queryInterface.addColumn('calling_leads', 'lead_source', {
        type: Sequelize.STRING(40),
        allowNull: true
      });
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('calling_leads');
    if (table.lead_source) {
      await queryInterface.removeColumn('calling_leads', 'lead_source');
    }
  }
};
