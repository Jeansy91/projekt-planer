/** The rows of one Lane. `children` are its headings, which are not split from the first row by a page break. */
const PrintPlanGroup = ({ children, first, rest }) => (
  <>
    <tbody className="break-inside-avoid">
      {children}
      {first}
    </tbody>
    <tbody>{rest}</tbody>
  </>
);

export default PrintPlanGroup;
