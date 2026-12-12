const token=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
const form=document.querySelector('form');
const feedback=form.querySelector('[role=status]');
const submit=form.querySelector('button');
if(!/^[\w-]{43}$/.test(token)){
  feedback.textContent='Link inválido. Volte ao login e solicite outro link.';
  submit.disabled=true;
}
form.addEventListener('submit',async event=>{
  event.preventDefault();
  const password=form.elements.password.value;
  if(password!==form.elements.confirmation.value){
    feedback.textContent='As senhas não coincidem.';
    return;
  }
  submit.disabled=true;
  feedback.textContent='Salvando…';
  try{
    const response=await fetch('/api/password-reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,password})});
    const result=await response.json();
    if(!response.ok)throw new Error(result.message);
    form.reset();
    feedback.textContent='Senha atualizada! Entre com a nova senha.';
    location.replace('/?login=1');
  }catch(error){
    feedback.textContent=error.message||'Tente novamente mais tarde.';
    submit.disabled=false;
  }
});
