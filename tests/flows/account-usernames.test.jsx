import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import UsernameField from '../../src/features/accountIdentity/UsernameField';
import { signInWithIdentifier } from '../../src/features/accountIdentity/signIn';
import { useFeedback } from '../../src/feedback/useFeedback';
import { supabase } from '../../src/shared/api/supabase';
vi.mock('../../src/shared/api/supabase',()=>({supabase:{from:vi.fn(),rpc:vi.fn(),functions:{invoke:vi.fn()},auth:{setSession:vi.fn()}}}));
vi.mock('../../src/feedback/useFeedback',()=>({useFeedback:vi.fn()}));
const showMessage=vi.fn(),showSectionFailure=vi.fn(),single=vi.fn();
beforeEach(()=>{
 vi.resetAllMocks();
 useFeedback.mockReturnValue({showMessage,showSectionFailure});
 supabase.from.mockReturnValue({select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),single});
 single.mockResolvedValue({data:{username:'old_name'},error:null});
});
it('edits the username through the own-account RPC and keeps the field open on a taken name',async()=>{
 supabase.rpc.mockResolvedValueOnce({data:{error:'username_taken'},error:null}).mockResolvedValueOnce({data:{username:'new_name'},error:null});
 render(<UsernameField userId="owner"/>);
 await waitFor(()=>expect(screen.getByDisplayValue('old_name')).toBeVisible());
 fireEvent.click(screen.getByRole('button',{name:'Editar'}));
 fireEvent.change(screen.getByPlaceholderText('Seu username'),{target:{value:'@NEW_NAME'}});
 fireEvent.click(screen.getByRole('button',{name:'Salvar'}));
 await waitFor(()=>expect(showMessage).toHaveBeenCalledWith('identity.taken'));
 expect(screen.getByPlaceholderText('Seu username')).not.toHaveAttribute('readonly');
 fireEvent.click(screen.getByRole('button',{name:'Salvar'}));
 await waitFor(()=>expect(showMessage).toHaveBeenCalledWith('identity.saved'));
 expect(supabase.rpc).toHaveBeenLastCalledWith('set_account_username',{p_username:'new_name',p_user_id:'owner'});
 expect(screen.getByDisplayValue('new_name')).toHaveAttribute('readonly');
});
it('rejects invalid input before requesting a save and never confirms an unknown result',async()=>{
 render(<UsernameField userId="owner"/>);
 await screen.findByDisplayValue('old_name');fireEvent.click(screen.getByRole('button',{name:'Editar'}));
 fireEvent.change(screen.getByPlaceholderText('Seu username'),{target:{value:'new name'}});
 fireEvent.click(screen.getByRole('button',{name:'Salvar'}));
 expect(showMessage).toHaveBeenCalledWith('identity.invalid');expect(supabase.rpc).not.toHaveBeenCalled();
 supabase.rpc.mockResolvedValue({data:null,error:null});
 fireEvent.change(screen.getByPlaceholderText('Seu username'),{target:{value:'new_name'}});
 fireEvent.click(screen.getByRole('button',{name:'Salvar'}));
 await waitFor(()=>expect(showSectionFailure).toHaveBeenCalledTimes(1));
 expect(showMessage).not.toHaveBeenCalledWith('identity.saved');
 expect(typeof showSectionFailure.mock.calls[0][1].retry.run).toBe('function');
});
it('discards a profile response after changing accounts',async()=>{
 const stale=Promise.withResolvers();single.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({data:{username:'second_account'},error:null});
 const view=render(<UsernameField key="first" userId="first"/>);
 view.rerender(<UsernameField key="second" userId="second"/>);
 await screen.findByDisplayValue('second_account');
 await act(async()=>stale.resolve({data:{username:'old_account'},error:null}));
 expect(screen.queryByDisplayValue('old_account')).not.toBeInTheDocument();
 expect(screen.getByDisplayValue('second_account')).toBeVisible();
});
it('installs only the authenticated session returned by the credential Edge',async()=>{
 supabase.functions.invoke.mockResolvedValue({data:{access_token:'fixture-access',refresh_token:'fixture-refresh'},error:null});
 const data={user:{id:'fixture'},session:{access_token:'fixture-access'}};
 supabase.auth.setSession.mockResolvedValue({data,error:null});
 expect(await signInWithIdentifier({identifier:'@ANA',password:'password'})).toEqual({data,error:null});
 expect(supabase.functions.invoke).toHaveBeenCalledWith('sign-in',{body:{identifier:'@ANA',password:'password'}});
 expect(supabase.auth.setSession).toHaveBeenCalledWith({access_token:'fixture-access',refresh_token:'fixture-refresh'});
 expect(supabase.from).not.toHaveBeenCalled();expect(supabase.rpc).not.toHaveBeenCalled();
});
it('does not install a session on a denied or incomplete sign-in response',async()=>{
 supabase.functions.invoke.mockResolvedValueOnce({error:{context:Response.json({error:'invalid_credentials'},{status:400})}}).mockResolvedValueOnce({data:{},error:null});
 await expect(signInWithIdentifier({identifier:'nobody',password:'password'})).rejects.toMatchObject({code:'invalid_credentials'});
 await expect(signInWithIdentifier({identifier:'nobody',password:'password'})).rejects.toThrow('login_unavailable');
 expect(supabase.auth.setSession).not.toHaveBeenCalled();
});
