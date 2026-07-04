import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { requireWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { mapRateLimitError } from '../../../../lib/conta-azul-api/map-rate-limit-error.js'
import { restFetchService } from '../../../../lib/rest-fetch/index.js'

export async function contaAzulRestVendaBusca(
  _parent: unknown,
  args: {
    tenantId: string
    storeId: string
    dataInicio?: string | null
    dataFim?: string | null
  },
  context: AppContext
) {
  requireWorkerAuth(context)
  try {
    return await restFetchService.fetchVendaBusca(
      args.tenantId,
      args.storeId,
      args.dataInicio,
      args.dataFim
    )
  } catch (err) {
    mapRateLimitError(err)
  }
}

export async function contaAzulRestVendaItens(
  _parent: unknown,
  args: { tenantId: string; storeId: string; saleId: string },
  context: AppContext
) {
  requireWorkerAuth(context)
  try {
    return await restFetchService.fetchVendaItens(
      args.tenantId,
      args.storeId,
      args.saleId
    )
  } catch (err) {
    mapRateLimitError(err)
  }
}

export async function contaAzulRestVendaVendedores(
  _parent: unknown,
  args: { tenantId: string; storeId: string },
  context: AppContext
) {
  requireWorkerAuth(context)
  try {
    return await restFetchService.fetchVendaVendedores(args.tenantId, args.storeId)
  } catch (err) {
    mapRateLimitError(err)
  }
}
