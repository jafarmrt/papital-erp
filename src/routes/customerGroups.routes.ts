import { Router } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { authorizePermission } from '../middleware/authorize.js';
import { validate, paramsIdSchema, numericIdString } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import {
  assignCustomerGroup, createCustomerGroup, deleteCustomerGroup, listCustomerGroups, updateCustomerGroup,
} from '../services/customers/customerGroups.service.js';
import { CUSTOMER_GROUP_ASSIGN_MAX, CUSTOMER_GROUP_NAME_MAX } from '../lib/customers/customerGroups.js';

const router = Router();
router.use(authenticateToken);

const idInput = z.number().int().positive().max(2147483647);
const versionInput = z.number().int().positive('نسخه گروه باید مثبت باشد');
const groupBody = z.object({
  name: z.string().max(CUSTOMER_GROUP_NAME_MAX * 2, 'نام گروه بیش از اندازه بلند است'),
  isSiteDefault: z.boolean().optional(),
}).strict();

const createGroupValidation = z.object({ body: groupBody });
const updateGroupValidation = z.object({
  body: groupBody.extend({ version: versionInput }).strict(),
  params: z.object({ id: numericIdString }),
});
const assignGroupValidation = z.object({
  body: z.object({
    groupId: idInput.nullable(),
    parties: z.array(z.object({ id: idInput, version: z.number().int().positive() }).strict())
      .min(1, 'هیچ مشتری‌ای انتخاب نشده است')
      .max(CUSTOMER_GROUP_ASSIGN_MAX, `هر بار حداکثر ${CUSTOMER_GROUP_ASSIGN_MAX.toLocaleString('fa-IR')} مشتری در گروه گذاشته می‌شود`),
  }).strict(),
});

// v12: customer groups (docs/rules/crm.md «Customer Groups»); the names are also read by the filters of the reports and lists
router.get('/customers/groups', authorizePermission(...READ_PERMISSIONS.customerGroups), asyncHandler(async (_req, res) => {
  res.json({ data: await listCustomerGroups() });
}));

router.post('/customers/groups', authorizePermission('customers.manage'), validate(createGroupValidation), asyncHandler(async (req, res) => {
  res.status(201).json(await createCustomerGroup(req, req.body));
}));

router.put('/customers/groups/assign', authorizePermission('customers.manage'), validate(assignGroupValidation), asyncHandler(async (req, res) => {
  res.json({ success: true, ...await assignCustomerGroup(req, req.body) });
}));

router.put('/customers/groups/:id', authorizePermission('customers.manage'), validate(updateGroupValidation), asyncHandler(async (req, res) => {
  res.json(await updateCustomerGroup(req, Number(req.params.id), req.body));
}));

router.delete('/customers/groups/:id', authorizePermission('customers.manage'), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  res.json({ success: true, ...await deleteCustomerGroup(req, Number(req.params.id)) });
}));

export default router;
