'use strict';

/** §DP / FE §111 — IFSC stored as typed (any non-empty); widen past strict 11-char format. */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn('quotations', 'bankIfsc', {
      type: Sequelize.STRING(32),
      allowNull: true
    });
    await queryInterface.changeColumn('quotations', 'fileBankIfsc', {
      type: Sequelize.STRING(32),
      allowNull: true
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.changeColumn('quotations', 'bankIfsc', {
      type: Sequelize.STRING(11),
      allowNull: true
    });
    await queryInterface.changeColumn('quotations', 'fileBankIfsc', {
      type: Sequelize.STRING(11),
      allowNull: true
    });
  }
};
