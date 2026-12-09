/* Small deterministic statistics kernel compiled to WebAssembly. */
extern unsigned char __heap_base;
static unsigned int heap_top = 0;

unsigned int taa_heap_top(void) {
  if (!heap_top) heap_top = (unsigned int)&__heap_base;
  return heap_top;
}

unsigned int taa_alloc(unsigned int bytes) {
  unsigned int p = taa_heap_top();
  p = (p + 7u) & ~7u;
  heap_top = p + bytes;
  return p;
}

void taa_reset(void) { heap_top = (unsigned int)&__heap_base; }

static void swap(double *a, double *b) { double t=*a; *a=*b; *b=t; }
static void quicksort(double *a, int lo, int hi) {
  int i=lo, j=hi;
  double pivot=a[lo+(hi-lo)/2];
  while(i<=j) {
    while(a[i]<pivot) i++;
    while(a[j]>pivot) j--;
    if(i<=j) { swap(&a[i],&a[j]); i++; j--; }
  }
  if(lo<j) quicksort(a,lo,j);
  if(i<hi) quicksort(a,i,hi);
}

void taa_sort(double *values, int n) { if(values && n>1) quicksort(values,0,n-1); }

double taa_gini(double *values, int n) {
  if(!values || n<=0) return 0.0;
  quicksort(values,0,n-1);
  double sum=0.0, weighted=0.0;
  for(int i=0;i<n;i++) { sum+=values[i]; weighted+=(double)(i+1)*values[i]; }
  if(sum<=0.0) return 0.0;
  return (2.0*weighted)/(n*sum)-((double)n+1.0)/(double)n;
}

double taa_quantile(double *values, int n, double q) {
  if(!values || n<=0) return 0.0;
  if(q<0.0) q=0.0; if(q>1.0) q=1.0;
  quicksort(values,0,n-1);
  double pos=(double)(n-1)*q;
  int lo=(int)pos, hi=lo+1;
  if(hi>=n) return values[lo];
  double fraction=pos-(double)lo;
  return values[lo]+fraction*(values[hi]-values[lo]);
}
