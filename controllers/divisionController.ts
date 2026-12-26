import { Request, Response } from 'express';
import { addDivision, listDivisions } from '../utils/divisions';
import { logError } from '../utils/loggerHelper';

export const getDivisions = async (_req: Request, res: Response): Promise<void> => {
  try {
    const divisions = await listDivisions();
    res.json({ success: true, data: { divisions } });
  } catch (error) {
    logError('Could not list divisions', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Could not list divisions' }
    });
  }
};

export const createDivision = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = await addDivision(req.body?.name ?? req.body?.division);
    const divisions = await listDivisions();
    res.status(201).json({ success: true, data: { name, divisions } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not add division';
    const status = message === 'Division name is required' ? 400 : 500;
    if (status === 500) logError('Could not add division', error);
    res.status(status).json({
      success: false,
      error: { code: status === 400 ? 'VAL_001' : 'SYS_001', message }
    });
  }
};
