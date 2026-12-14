import { Request, Response } from 'express';
import { Op, Sequelize } from 'sequelize';
import {
  Customer,
  Dealer,
  OfficeOutsideRecord,
  Quotation,
  Subvendor
} from '../models/index-quotation';
import { logError } from '../utils/loggerHelper';
import {
  loadPiUploadFieldsMap,
  piMarkedUploadedApiFields,
  piUploadApiFields
} from '../utils/accountPiUploads';
import {
  officeOutsidePiMarkedUploadedFields,
  parseOfficeOutsidePiKeys,
  resolveOfficeOutsidePiFields
} from '../utils/officeOutsideApi';

/**
 * §DD — Accounts top-level “PI Upload” tab lean queue.
 * A) Dealer quotations already Sent to installer
 * B) Office Outside records with Sent to Outside
 * No ledger / profit / installments — flags + PI URLs only.
 */

type QueueRow = {
  id: string;
  source: 'quotation' | 'office_outside';
  customerName: string;
  customerMobile: string;
  dealerName: string | null;
  dealerMobile: string | null;
  sentToInstaller?: boolean;
  sentToOutside?: boolean;
  installationReadyForInstaller?: boolean;
  sentToOutsideAt?: string | null;
  piUploadUrl: string | null;
  piUploadUrls: string[];
  pi_upload_url: string | null;
  pi_upload_urls: string[];
  updatedAt?: string | null;
};

const fail = (res: Response, status: number, code: string, message: string): void => {
  res.status(status).json({ success: false, error: { code, message } });
};

const personName = (first?: unknown, last?: unknown, fallback?: unknown): string => {
  const n = `${first || ''} ${last || ''}`.trim();
  return n || String(fallback || '').trim();
};

/** GET /account-management/pi-upload-queue (alias: /admin/pi-upload-queue) */
export const getAccountsPiUploadQueue = async (req: Request, res: Response): Promise<void> => {
  try {
    const search = String(req.query.search ?? req.query.q ?? '').trim();
    const like = search ? `%${search}%` : '';

    const quotationWhere: Record<string, unknown> = {
      [Op.or]: [
        { installationReadyForInstaller: true },
        { installationReleasedAt: { [Op.ne]: null } }
      ]
    };
    if (like) {
      (quotationWhere as any)[Op.and] = [
        {
          [Op.or]: [
            { id: { [Op.iLike]: like } },
            Sequelize.where(Sequelize.col('customer.firstName'), { [Op.iLike]: like }),
            Sequelize.where(Sequelize.col('customer.lastName'), { [Op.iLike]: like }),
            Sequelize.where(Sequelize.col('customer.mobile'), { [Op.iLike]: like }),
            Sequelize.where(Sequelize.col('dealer.firstName'), { [Op.iLike]: like }),
            Sequelize.where(Sequelize.col('dealer.lastName'), { [Op.iLike]: like }),
            Sequelize.where(Sequelize.col('dealer.mobile'), { [Op.iLike]: like })
          ]
        }
      ];
    }

    const ooWhere: Record<string, unknown> = {
      sentToOutsideAt: { [Op.ne]: null }
    };
    if (like) {
      (ooWhere as any)[Op.and] = [
        {
          [Op.or]: [
            Sequelize.where(Sequelize.cast(Sequelize.col('OfficeOutsideRecord.id'), 'text'), {
              [Op.iLike]: like
            }),
            { customerName: { [Op.iLike]: like } },
            { customerMobile: { [Op.iLike]: like } },
            Sequelize.where(Sequelize.col('vendor.name'), { [Op.iLike]: like }),
            Sequelize.where(Sequelize.col('vendor.mobile'), { [Op.iLike]: like })
          ]
        }
      ];
    }

    const [quotations, outsideRows] = await Promise.all([
      Quotation.findAll({
        where: quotationWhere as any,
        attributes: [
          'id',
          'dealerId',
          'installationReadyForInstaller',
          'installationReleasedAt',
          'updatedAt'
        ],
        include: [
          {
            model: Customer,
            as: 'customer',
            attributes: ['id', 'firstName', 'lastName', 'mobile'],
            required: false
          },
          {
            model: Dealer,
            as: 'dealer',
            attributes: ['id', 'firstName', 'lastName', 'mobile'],
            required: false
          }
        ],
        order: [['updatedAt', 'DESC']],
        limit: 500
      }),
      OfficeOutsideRecord.findAll({
        where: ooWhere as any,
        attributes: [
          'id',
          'customerName',
          'customerMobile',
          'vendorId',
          'sentToOutsideAt',
          'piUploadUrls',
          'piUploadUrl',
          'updatedAt'
        ],
        include: [
          {
            model: Subvendor,
            as: 'vendor',
            attributes: ['id', 'name', 'mobile', 'contactName'],
            required: false
          }
        ],
        order: [['updatedAt', 'DESC']],
        limit: 500
      })
    ]);

    const piByQuotationId = await loadPiUploadFieldsMap(quotations.map((q) => String(q.id)));

    const quotationItems: QueueRow[] = quotations.map((q) => {
      const customer = (q as any).customer;
      const dealer = (q as any).dealer;
      const ready =
        Boolean(q.installationReadyForInstaller) || q.installationReleasedAt != null;
      const pi = piByQuotationId.get(String(q.id)) || piUploadApiFields([]);
      return {
        id: String(q.id),
        source: 'quotation',
        customerName: personName(customer?.firstName, customer?.lastName),
        customerMobile: String(customer?.mobile || ''),
        customer_name: personName(customer?.firstName, customer?.lastName),
        customer_mobile: String(customer?.mobile || ''),
        dealerName: personName(dealer?.firstName, dealer?.lastName) || null,
        dealerMobile: dealer?.mobile ? String(dealer.mobile) : null,
        dealer_name: personName(dealer?.firstName, dealer?.lastName) || null,
        dealer_mobile: dealer?.mobile ? String(dealer.mobile) : null,
        sentToInstaller: ready,
        sent_to_installer: ready,
        installationReadyForInstaller: ready,
        installation_ready_for_installer: ready,
        ...pi,
        ...piMarkedUploadedApiFields(q as unknown as Record<string, unknown>),
        updatedAt: q.updatedAt ? new Date(q.updatedAt).toISOString() : null,
        updated_at: q.updatedAt ? new Date(q.updatedAt).toISOString() : null
      } as QueueRow;
    });

    const outsideItems: QueueRow[] = await Promise.all(
      outsideRows.map(async (row) => {
        const plain = row.get({ plain: true }) as Record<string, any>;
        const vendor = plain.vendor || {};
        const vendorName = vendor.name ? String(vendor.name) : null;
        const vendorMobile = vendor.mobile ? String(vendor.mobile) : null;
        const pi = await resolveOfficeOutsidePiFields(parseOfficeOutsidePiKeys(plain));
        const sentAt = plain.sentToOutsideAt
          ? new Date(plain.sentToOutsideAt).toISOString()
          : null;
        return {
          id: String(plain.id),
          source: 'office_outside',
          customerName: String(plain.customerName || ''),
          customerMobile: String(plain.customerMobile || ''),
          customer_name: String(plain.customerName || ''),
          customer_mobile: String(plain.customerMobile || ''),
          dealerName: vendorName,
          dealerMobile: vendorMobile,
          dealer_name: vendorName,
          dealer_mobile: vendorMobile,
          vendorName,
          vendor_name: vendorName,
          outsideVendorName: vendorName,
          outside_vendor_name: vendorName,
          vendorMobile,
          vendor_mobile: vendorMobile,
          outsideVendorMobile: vendorMobile,
          outside_vendor_mobile: vendorMobile,
          sentToOutside: true,
          sent_to_outside: true,
          sentToOutsideAt: sentAt,
          sent_to_outside_at: sentAt,
          ...pi,
          ...officeOutsidePiMarkedUploadedFields(plain),
          updatedAt: plain.updatedAt ? new Date(plain.updatedAt).toISOString() : null,
          updated_at: plain.updatedAt ? new Date(plain.updatedAt).toISOString() : null
        } as QueueRow;
      })
    );

    const items = [...quotationItems, ...outsideItems].sort((a, b) => {
      const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return tb - ta;
    });

    res.json({
      success: true,
      data: {
        items,
        records: items,
        queue: items,
        counts: {
          all: items.length,
          quotation: quotationItems.length,
          office_outside: outsideItems.length
        }
      }
    });
  } catch (error) {
    logError('Accounts PI upload queue error', error);
    fail(res, 500, 'SYS_001', 'Internal server error');
  }
};
